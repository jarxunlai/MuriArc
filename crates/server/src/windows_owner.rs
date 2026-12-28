//! Verify the owner of the browser's end of a personal loopback connection.
use std::{
    mem::{offset_of, size_of, size_of_val},
    net::{SocketAddr, SocketAddrV4},
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr,
};
use windows_sys::Win32::{
    Foundation::{ERROR_INSUFFICIENT_BUFFER, HANDLE},
    NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCP_STATE_ESTAB, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID,
        TCP_TABLE_OWNER_PID_CONNECTIONS,
    },
    Networking::WinSock::AF_INET,
    Security::{
        EqualSid, GetTokenInformation, SECURITY_MAX_SID_SIZE, TOKEN_QUERY, TOKEN_USER,
        TokenSessionId, TokenUser,
    },
    System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    },
};

pub(super) fn same_user(peer: SocketAddr, server: SocketAddr) -> bool {
    let (SocketAddr::V4(peer), SocketAddr::V4(server)) = (peer, server) else {
        return false;
    };
    if !peer.ip().is_loopback() || !server.ip().is_loopback() {
        return false;
    }
    let Some(pid) = client_pid(peer, server) else {
        return false;
    };
    // SAFETY: the PID is from the OS table, and only query access is requested.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return false;
    }
    // SAFETY: the non-null handle returned by OpenProcess is transferred once.
    let process = unsafe { OwnedHandle::from_raw_handle(process) };
    // SAFETY: GetCurrentProcess returns a borrowed pseudo handle.
    let Some(owner) = identity(unsafe { GetCurrentProcess() }) else {
        return false;
    };
    let Some(client) = identity(process.as_raw_handle()) else {
        return false;
    };
    // SAFETY: the SID buffers remain boxed and alive through EqualSid. Recheck
    // the socket after opening the process so closed/reused peers fail shut.
    owner.session == client.session
        && unsafe { EqualSid(owner.user.user.User.Sid, client.user.user.User.Sid) } != 0
        && client_pid(peer, server) == Some(pid)
}

fn client_pid(peer: SocketAddrV4, server: SocketAddrV4) -> Option<u32> {
    let mut bytes = 0u32;
    for _ in 0..4 {
        if bytes > 16 * 1024 * 1024 {
            return None;
        }
        let mut storage = vec![0u32; (bytes as usize).div_ceil(size_of::<u32>())];
        let output = if storage.is_empty() {
            ptr::null_mut()
        } else {
            storage.as_mut_ptr().cast()
        };
        // SAFETY: the buffer is DWORD-aligned and sized for the input byte
        // count, or null for a size query. The table can grow during sizing.
        let result = unsafe {
            GetExtendedTcpTable(
                output,
                &mut bytes,
                0,
                AF_INET.into(),
                TCP_TABLE_OWNER_PID_CONNECTIONS,
                0,
            )
        };
        if result == ERROR_INSUFFICIENT_BUFFER {
            continue;
        }
        let count = *storage.first()? as usize;
        let offset = offset_of!(MIB_TCPTABLE_OWNER_PID, table);
        if result != 0
            || bytes as usize > size_of_val(storage.as_slice())
            || offset.checked_add(count.checked_mul(size_of::<MIB_TCPROW_OWNER_PID>())?)?
                > bytes as usize
        {
            return None;
        }
        // SAFETY: count and extent were checked above. Rows consist of DWORDs
        // and the C header supplies the start offset of the first row.
        let rows = unsafe {
            std::slice::from_raw_parts(
                storage
                    .as_ptr()
                    .byte_add(offset)
                    .cast::<MIB_TCPROW_OWNER_PID>(),
                count,
            )
        };
        return rows
            .iter()
            .find(|row| {
                row.dwState == MIB_TCP_STATE_ESTAB as u32
                    && row.dwLocalAddr.to_ne_bytes() == peer.ip().octets()
                    && row.dwRemoteAddr.to_ne_bytes() == server.ip().octets()
                    && u16::from_be(row.dwLocalPort as u16) == peer.port()
                    && u16::from_be(row.dwRemotePort as u16) == server.port()
            })
            .map(|row| row.dwOwningPid);
    }
    None
}

#[repr(C)]
struct UserBuffer {
    user: TOKEN_USER,
    sid: [u8; SECURITY_MAX_SID_SIZE as usize],
}

struct Identity {
    user: Box<UserBuffer>,
    session: u32,
}

fn identity(process: HANDLE) -> Option<Identity> {
    let mut token = ptr::null_mut();
    // SAFETY: caller holds a valid process handle and token is a writable out pointer.
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return None;
    }
    // SAFETY: OpenProcessToken returned an owned token handle.
    let token = unsafe { OwnedHandle::from_raw_handle(token) };
    let mut result = Identity {
        user: Box::new(UserBuffer {
            user: TOKEN_USER::default(),
            sid: [0; SECURITY_MAX_SID_SIZE as usize],
        }),
        session: 0,
    };
    let mut written = 0;
    // SAFETY: Windows writes the TOKEN_USER and its SID into one stable,
    // aligned allocation, and the session ID into a separate DWORD.
    unsafe {
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            ptr::from_mut(result.user.as_mut()).cast(),
            size_of::<UserBuffer>() as u32,
            &mut written,
        ) == 0
            || GetTokenInformation(
                token.as_raw_handle(),
                TokenSessionId,
                ptr::from_mut(&mut result.session).cast(),
                size_of::<u32>() as u32,
                &mut written,
            ) == 0
        {
            return None;
        }
    }
    Some(result)
}

#[test]
fn checks_both_tcp_endpoints_for_a_live_local_client() {
    use std::net::{TcpListener, TcpStream};
    let listener = TcpListener::bind("127.0.0.23:0").unwrap();
    let address = listener.local_addr().unwrap();
    let _client = TcpStream::connect(address).unwrap();
    let (_accepted, peer) = listener.accept().unwrap();
    assert!(same_user(peer, address));
    assert!(!same_user(peer, "127.0.0.1:1".parse().unwrap()));
    assert!(!same_user("192.0.2.1:3300".parse().unwrap(), address));
}
