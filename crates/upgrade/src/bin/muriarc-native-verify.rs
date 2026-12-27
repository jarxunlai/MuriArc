//! Offline verifier for a native preview. There is no network or signing
//! capability in this helper. All trust originates in the installed bundle.
use std::{env, error::Error, fs, path::Path};

use chrono::Utc;
use muriarc_core::MigrationClass;
use muriarc_upgrade::{BOOTSTRAP_PROTOCOL_REVISION, TufVerifier, canonical_signed_bytes};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Chain {
    timestamp: Value,
    snapshot: Value,
    targets: Value,
}

fn read(path: &Path) -> Result<Vec<u8>, Box<dyn Error>> {
    let info = fs::symlink_metadata(path)?;
    if !info.is_file() || info.len() > 512 * 1024 {
        return Err("invalid metadata file".into());
    }
    Ok(fs::read(path)?)
}

fn verify() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [root, channel, target] = args.as_slice() else {
        return Err("expected root, chain and target".into());
    };
    let name = target.to_str().ok_or("invalid target")?;
    let now = Utc::now();
    let mut verifier = TufVerifier::from_trusted_root(&read(Path::new(root))?, now)?;
    let chain: Chain = serde_json::from_slice(&read(Path::new(channel))?)?;
    let release = verifier.verify_release(
        &canonical_signed_bytes(&chain.timestamp)?,
        &canonical_signed_bytes(&chain.snapshot)?,
        &canonical_signed_bytes(&chain.targets)?,
        name,
        now,
    )?;
    release.validate_for_controller()?;
    let manifest = &release.manifest;
    let pinned = manifest.artifacts.get(name).ok_or("missing artifact")?;
    if manifest.migration_class != MigrationClass::M0
        || manifest.bootstrap_protocol_revision != BOOTSTRAP_PROTOCOL_REVISION
        || manifest.postgres_major != 17
        || pinned.digest.as_str() != release.target_digest
        || pinned.size_bytes != release.target_length
        || pinned.media_type != "application/zip"
    {
        return Err("ineligible release".into());
    }
    println!("{}", serde_json::to_string(&release)?);
    Ok(())
}

fn main() {
    if verify().is_err() {
        eprintln!("Native update metadata rejected.");
        std::process::exit(1);
    }
}
