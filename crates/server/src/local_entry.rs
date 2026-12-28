//! Loopback only. The native entry owns the public socket, never opens the
//! database and never parses/retries HTTP. A connection stays with one worker.
use std::{
    io::{self, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    time::Duration,
};

use axum::serve::Listener;
use serde::Deserialize;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, copy},
    net::{TcpListener, TcpStream},
    task::JoinSet,
    time::timeout,
};
use uuid::Uuid;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Deserialize)]
struct Entry {
    id: Uuid,
}

#[derive(Deserialize)]
struct Route {
    entry: Entry,
    id: Uuid,
    permit: Uuid,
    port: u16,
}

async fn selection() -> Option<Uuid> {
    let bytes = tokio::fs::read("instance.json").await.ok()?;
    Some(serde_json::from_slice::<Route>(&bytes).ok()?.id)
}

pub fn announce(id: Uuid, addr: SocketAddr) -> io::Result<()> {
    let mut file = std::fs::File::create_new(format!(".listen-{id}"))?;
    writeln!(file, "{}", addr.port())
}

pub async fn selected(id: Uuid) -> bool {
    selection().await == Some(id)
}

/// Also retire a candidate orphaned by a controller crash. A live worker
/// never steps down just because of a transient file read error.
pub async fn retired(id: Uuid) {
    let mut active = false;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
    loop {
        match selection().await {
            Some(current) if current == id => active = true,
            Some(_) if active => {
                tokio::time::sleep(Duration::from_secs(2)).await;
                return;
            }
            _ if !active && tokio::time::Instant::now() >= deadline => return,
            _ => {}
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

async fn connect(addr: SocketAddr, entry: Uuid, path: &Path) -> io::Result<TcpStream> {
    let route: Route = serde_json::from_slice(&tokio::fs::read(path).await?)?;
    if route.entry.id != entry || route.port < 1024 || route.port == addr.port() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut backend = TcpStream::connect((addr.ip(), route.port)).await?;
    backend.set_nodelay(true)?;
    // Random, independent per-launch values in the private control directory.
    // Never forward a browser byte to a stale port reused by another process.
    backend.write_all(route.permit.as_bytes()).await?;
    let mut response = [0; 16];
    backend.read_exact(&mut response).await?;
    if &response != route.id.as_bytes() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(backend)
}

async fn forward(mut client: TcpStream, addr: SocketAddr, entry: Uuid) -> io::Result<()> {
    client.set_nodelay(true)?;
    let path = Path::new("instance.json");
    // A switch may race connect(). Re-read the atomic pointer only before
    // touching the client stream. Replaying even part of a POST is unsafe.
    let mut backend = timeout(CONNECT_TIMEOUT, async {
        match connect(addr, entry, path).await {
            Ok(stream) => Ok(stream),
            Err(_) => connect(addr, entry, path).await,
        }
    })
    .await??;
    if addr == muriarc_server::WindowsPersonal::ADDRESS {
        // Only the fixed Windows listener can supply this tuple. Prepend it
        // before looking at any HTTP byte. The worker independently looks up
        // the owner of the original connection in the Windows TCP table.
        let SocketAddr::V4(peer) = client.peer_addr()? else {
            return Err(io::ErrorKind::PermissionDenied.into());
        };
        backend.write_all(&peer.ip().octets()).await?;
        backend.write_u16(peer.port()).await?;
    }
    pipe(&mut client, &mut backend).await
}

async fn pipe(client: &mut TcpStream, backend: &mut TcpStream) -> io::Result<()> {
    // A client half-close still expects its response. Once Axum finishes a
    // graceful drain and closes, an idle browser need not send its own FIN.
    let (mut downstream, mut response) = client.split();
    let (mut upstream, mut request) = backend.split();
    {
        let send_response = copy(&mut upstream, &mut response);
        tokio::pin!(send_response);
        tokio::select! {
            sent = &mut send_response => { sent?; }
            received = copy(&mut downstream, &mut request) => {
                received?;
                request.shutdown().await?;
                send_response.await?;
            }
        }
    }
    response.shutdown().await
}

pub async fn serve(addr: SocketAddr, id: Uuid) -> io::Result<()> {
    if !addr.ip().is_loopback() || addr.port() < 1024 || id.is_nil() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut listener = TcpListener::bind(addr).await?;
    announce(id, listener.local_addr()?)?;
    let stop = super::shutdown_signal(Some(PathBuf::from(format!("generation/.stop-{id}"))));
    tokio::pin!(stop);
    // A failed cold start must not leave a detached owner of the public port.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        let route = tokio::fs::read("instance.json").await.ok();
        if route
            .and_then(|bytes| serde_json::from_slice::<Route>(&bytes).ok())
            .is_some_and(|route| route.entry.id == id)
        {
            break;
        }
        tokio::select! {
            _ = &mut stop => return Ok(()),
            _ = tokio::time::sleep_until(deadline) => return Err(io::ErrorKind::TimedOut.into()),
            _ = tokio::time::sleep(Duration::from_millis(25)) => {},
        }
    }
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stop => break,
            Some(_) = connections.join_next(), if !connections.is_empty() => {},
            (client, _) = Listener::accept(&mut listener), if connections.len() < 2048 => {
                connections.spawn(forward(client, addr, id));
            }
        }
    }
    drop(listener);
    while connections.join_next().await.is_some() {}
    Ok(())
}

/// Only the native entry and its preflight client may talk to a staged worker.
/// Ordinary Server/Compose listeners never use this transport.
pub struct Worker {
    listener: TcpListener,
    permit: Uuid,
    id: Uuid,
    personal: bool,
    pending: JoinSet<io::Result<(TcpStream, SocketAddr)>>,
}

impl Worker {
    pub fn new(listener: TcpListener, permit: Uuid, id: Uuid, personal: bool) -> Self {
        Self {
            listener,
            permit,
            id,
            personal,
            pending: JoinSet::new(),
        }
    }
}

impl Listener for Worker {
    type Io = TcpStream;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (TcpStream, SocketAddr) {
        let (permit, id, personal) = (self.permit, self.id, self.personal);
        loop {
            tokio::select! {
                Some(result) = self.pending.join_next(), if !self.pending.is_empty() => {
                    if let Ok(Ok(connection)) = result {
                        return connection;
                    }
                }
                (mut stream, peer) = Listener::accept(&mut self.listener), if self.pending.len() < 128 => {
                    self.pending.spawn(async move {
                        let mut input = [0; 16];
                        timeout(CONNECT_TIMEOUT, stream.read_exact(&mut input)).await??;
                        if &input != permit.as_bytes() {
                            return Err(io::ErrorKind::PermissionDenied.into());
                        }
                        stream.set_nodelay(true)?;
                        stream.write_all(id.as_bytes()).await?;
                        let peer = if personal {
                            let mut tuple = [0; 6];
                            timeout(CONNECT_TIMEOUT, stream.read_exact(&mut tuple)).await??;
                            let [a, b, c, d, hi, lo] = tuple;
                            // All-zero probes are deliberately ineligible for
                            // WindowsPersonal::verify_entry.
                            SocketAddr::from(([a, b, c, d], u16::from_be_bytes([hi, lo])))
                        } else {
                            peer
                        };
                        Ok((stream, peer))
                    });
                }
            }
        }
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        self.listener.local_addr()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    async fn fixture(path: &Path, entry: Uuid) -> Worker {
        let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (permit, id) = (Uuid::new_v4(), Uuid::new_v4());
        let route = json!({
            "entry": {"id": entry}, "id": id, "permit": permit,
            "port": socket.local_addr().unwrap().port()
        });
        std::fs::write(path, route.to_string()).unwrap();
        Worker::new(socket, permit, id, false)
    }

    #[tokio::test]
    async fn active_stream_survives_pointer_change_and_new_connections_follow_it() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("route");
        let addr = "127.0.0.1:0".parse().unwrap();
        let entry = Uuid::new_v4();
        let mut first = fixture(&path, entry).await;
        assert!(connect(addr, Uuid::new_v4(), &path).await.is_err());
        let mut unrelated = TcpStream::connect(first.local_addr().unwrap())
            .await
            .unwrap();
        unrelated.write_all(&[0; 16]).await.unwrap();
        let (old, (mut before, _)) = tokio::join!(connect(addr, entry, &path), first.accept());
        let mut second = fixture(&path, entry).await;
        let (new, (mut after, _)) = tokio::join!(connect(addr, entry, &path), second.accept());
        new.unwrap().write_all(b"new").await.unwrap();
        old.unwrap().write_all(b"old").await.unwrap();
        let mut bytes = [0; 3];
        before.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"old");
        after.read_exact(&mut bytes).await.unwrap();
        assert_eq!(&bytes, b"new");
    }

    #[tokio::test]
    async fn personal_peer_comes_from_the_private_transport_and_probes_have_no_identity() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("route");
        let entry = Uuid::new_v4();
        let mut worker = fixture(&path, entry).await;
        worker.personal = true;
        let addr = "127.0.0.1:0".parse().unwrap();
        for tuple in [[127, 0, 0, 1, 0x12, 0x34], [0; 6]] {
            let open = async {
                let mut io = connect(addr, entry, &path).await.unwrap();
                io.write_all(&tuple).await.unwrap();
                io.write_all(b"GET / HTTP/1.1\r\nX-Forwarded-For: 127.0.0.2\r\n\r\n")
                    .await
                    .unwrap();
            };
            let ((), (mut stream, peer)) = tokio::join!(open, worker.accept());
            if tuple == [0; 6] {
                assert!(!peer.ip().is_loopback());
            } else {
                assert_eq!(peer, "127.0.0.1:4660".parse().unwrap());
            }
            let mut prefix = [0; 3];
            stream.read_exact(&mut prefix).await.unwrap();
            assert_eq!(&prefix, b"GET");
        }
    }

    #[tokio::test]
    async fn idle_browser_does_not_hold_a_drained_worker_open() {
        async fn pair() -> (TcpStream, TcpStream) {
            let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let (stream, peer) = tokio::join!(
                TcpStream::connect(socket.local_addr().unwrap()),
                socket.accept()
            );
            (stream.unwrap(), peer.unwrap().0)
        }
        let (mut browser, mut client) = pair().await;
        let (mut backend, mut server) = pair().await;
        let relay = tokio::spawn(async move { pipe(&mut client, &mut backend).await });
        server.write_all(b"complete").await.unwrap();
        server.shutdown().await.unwrap();
        let mut bytes = Vec::new();
        timeout(CONNECT_TIMEOUT, browser.read_to_end(&mut bytes))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(bytes, b"complete");
        timeout(CONNECT_TIMEOUT, relay)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
    }

    #[tokio::test]
    async fn entry_rejects_non_loopback_and_an_unrelated_listener() {
        let entry = Uuid::new_v4();
        assert!(serve("0.0.0.0:8787".parse().unwrap(), entry).await.is_err());
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("route");
        let worker = fixture(&path, entry).await;
        let wrong = async {
            let (mut peer, _) = worker.listener.accept().await.unwrap();
            peer.write_all(&[0; 16]).await.unwrap();
        };
        let (result, ()) =
            tokio::join!(connect("127.0.0.1:0".parse().unwrap(), entry, &path), wrong);
        assert!(result.is_err());
    }
}
