//! Operator-side preview signing tool. Never packaged in a runtime.
use std::{collections::BTreeMap, env, error::Error, fs, io::Write, path::Path};

use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{Duration, Utc};
use muriarc_core::{BackendKind, MigrationClass, ReleaseArtifact, ReleaseManifest};
use muriarc_store_postgres::PostgresStore;
use muriarc_store_sqlite::SqliteStore;
use muriarc_upgrade::{
    MetadataFile, MetadataSignature, RootMetadata, SignedMetadata, SnapshotMetadata,
    TargetDescription, TargetsMetadata, TimestampMetadata, TufKey, TufKeyValue, TufRole,
    TufVerifier, canonical_signed_bytes,
};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const KEY: &str = "muriarc-native-preview";
const SPEC: &str = "1.0.0";

fn sign<T: Serialize>(key: &Ed25519KeyPair, value: T) -> Result<SignedMetadata<T>> {
    let signature = key.sign(&canonical_signed_bytes(&value)?);
    Ok(SignedMetadata {
        signed: value,
        signatures: vec![MetadataSignature {
            keyid: KEY.to_owned(),
            sig: STANDARD.encode(signature.as_ref()),
        }],
    })
}

fn create(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

fn init(home: &Path) -> Result<()> {
    let bytes =
        Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "key generation")?;
    let key = Ed25519KeyPair::from_pkcs8(bytes.as_ref()).map_err(|_| "private key")?;
    let root = sign(
        &key,
        RootMetadata {
            metadata_type: "root".into(),
            spec_version: SPEC.into(),
            version: 1,
            expires: Utc::now() + Duration::days(3650),
            consistent_snapshot: true,
            keys: BTreeMap::from([(
                KEY.into(),
                TufKey {
                    keytype: "ed25519".into(),
                    scheme: "ed25519".into(),
                    keyval: TufKeyValue {
                        public: STANDARD.encode(key.public_key().as_ref()),
                    },
                },
            )]),
            roles: ["root", "timestamp", "snapshot", "targets"]
                .into_iter()
                .map(|name| {
                    (
                        name.into(),
                        TufRole {
                            keyids: vec![KEY.into()],
                            threshold: 1,
                        },
                    )
                })
                .collect(),
        },
    )?;
    let public = canonical_signed_bytes(&root)?;
    TufVerifier::from_trusted_root(&public, Utc::now())?;
    create(&home.join("preview.pk8"), bytes.as_ref())?;
    create(&home.join("root.json"), &public)
}

fn description(bytes: &[u8], version: u64) -> MetadataFile {
    MetadataFile {
        version,
        length: bytes.len() as u64,
        hashes: BTreeMap::from([("sha256".into(), format!("{:x}", Sha256::digest(bytes)))]),
    }
}

fn publish(home: &Path, path: &Path, version: u64) -> Result<()> {
    let secret = home.join("preview.pk8");
    let metadata = fs::symlink_metadata(&secret)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err("expected owner-only key".into());
        }
    }
    if !metadata.is_file() || metadata.len() > 4096 || fs::metadata(path)?.len() > 128 * 1024 * 1024
    {
        return Err("unexpected input size".into());
    }
    let key = Ed25519KeyPair::from_pkcs8(&fs::read(secret)?).map_err(|_| "private key")?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("asset name")?;
    let archive = description(&fs::read(path)?, version);
    let sqlite = SqliteStore::compiled_release_identity();
    let pg = PostgresStore::compiled_release_identity();
    let artifact = ReleaseArtifact {
        media_type: "application/zip".into(),
        digest: format!("sha256:{}", archive.hashes["sha256"]).parse()?,
        size_bytes: archive.length,
    };
    let custom = ReleaseManifest {
        format_version: 1,
        application_version: pg.application_version,
        data_epoch: pg.data_epoch,
        gateway_contract_revision: pg.gateway_contract_revision,
        backend_states: BTreeMap::from([
            (BackendKind::Sqlite, sqlite.backend_state_digest),
            (BackendKind::Postgres, pg.backend_state_digest),
        ]),
        postgres_major: 17,
        bootstrap_protocol_revision: 1,
        controller_protocol_min: 1,
        controller_protocol_max: 1,
        migration_class: MigrationClass::M0,
        artifacts: BTreeMap::from([(name.to_owned(), artifact)]),
    };
    let expires = Utc::now() + Duration::days(90);
    let targets = sign(
        &key,
        TargetsMetadata {
            metadata_type: "targets".into(),
            spec_version: SPEC.into(),
            version,
            expires,
            targets: BTreeMap::from([(
                name.to_owned(),
                TargetDescription {
                    length: archive.length,
                    hashes: archive.hashes,
                    custom,
                },
            )]),
        },
    )?;
    let target_bytes = canonical_signed_bytes(&targets)?;
    let snapshot = sign(
        &key,
        SnapshotMetadata {
            metadata_type: "snapshot".into(),
            spec_version: SPEC.into(),
            version,
            expires,
            meta: BTreeMap::from([("targets.json".into(), description(&target_bytes, version))]),
        },
    )?;
    let snapshot_bytes = canonical_signed_bytes(&snapshot)?;
    let timestamp = sign(
        &key,
        TimestampMetadata {
            metadata_type: "timestamp".into(),
            spec_version: SPEC.into(),
            version,
            expires,
            meta: BTreeMap::from([(
                "snapshot.json".into(),
                description(&snapshot_bytes, version),
            )]),
        },
    )?;
    let now = Utc::now();
    let mut verifier = TufVerifier::from_trusted_root(&fs::read(home.join("root.json"))?, now)?;
    verifier
        .verify_release(
            &canonical_signed_bytes(&timestamp)?,
            &snapshot_bytes,
            &target_bytes,
            name,
            now,
        )?
        .validate_for_controller()?;
    let chain = json!({"timestamp": timestamp, "snapshot": snapshot, "targets": targets});
    create(
        &path.with_extension("tuf.json"),
        &canonical_signed_bytes(&chain)?,
    )
}

fn main() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [action, home] if action == "init" => init(Path::new(home)),
        [action, home, archive, version] if action == "sign" => {
            publish(Path::new(home), Path::new(archive), version.parse()?)
        }
        _ => Err("use scripts/native_update_release.py".into()),
    }
}
