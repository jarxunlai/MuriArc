//! Shared gate for adapter tests that need a disposable PostgreSQL database.
//!
//! Without a database URL such tests used to `return` early, which the test
//! harness reports as passed. In CI that turned a lost database configuration
//! into silent PostgreSQL coverage loss, so CI now fails instead of skipping.

pub const TEST_DATABASE_URL_ENV: &str = "MURIARC_TEST_DATABASE_URL";
pub const REQUIRE_POSTGRES_TESTS_ENV: &str = "MURIARC_REQUIRE_POSTGRES_TESTS";
const DISPOSABLE_DATABASE_MARKER: &str = "muriarc_test";

/// Returns the disposable PostgreSQL URL, or `None` after printing an explicit
/// SKIP when it is not configured locally.
///
/// # Panics
///
/// Panics when the URL is missing while `CI` or
/// `MURIARC_REQUIRE_POSTGRES_TESTS` is enabled, or when the URL does not name a
/// disposable `muriarc_test` or `muriarc_test_<shard>` database in its path.
pub fn postgres_test_url() -> Option<String> {
    let required = env_flag("CI") || env_flag(REQUIRE_POSTGRES_TESTS_ENV);
    match resolve(std::env::var(TEST_DATABASE_URL_ENV).ok(), required) {
        Ok(url) => url,
        Err(message) => panic!("{message}"),
    }
}

fn resolve(url: Option<String>, required: bool) -> Result<Option<String>, String> {
    match url.filter(|url| !url.trim().is_empty()) {
        Some(url) if is_disposable_postgres_url(&url) => Ok(Some(url)),
        Some(_) => Err(format!(
            "{TEST_DATABASE_URL_ENV} must name a disposable {DISPOSABLE_DATABASE_MARKER} or \
             {DISPOSABLE_DATABASE_MARKER}_<shard> PostgreSQL database in its URL path, without a dbname override"
        )),
        None if required => Err(format!(
            "{TEST_DATABASE_URL_ENV} is required when CI or {REQUIRE_POSTGRES_TESTS_ENV} is set; \
             PostgreSQL tests must not pass without running"
        )),
        None => {
            eprintln!("SKIP PostgreSQL test: {TEST_DATABASE_URL_ENV} is not set");
            Ok(None)
        }
    }
}

fn is_disposable_postgres_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    // Recovery tests change the path to select each temporary database. Even a
    // matching dbname today would take precedence over that new path.
    if !matches!(url.scheme(), "postgres" | "postgresql")
        || !url.has_authority()
        || url
            .query_pairs()
            .any(|(key, _)| key.eq_ignore_ascii_case("dbname"))
    {
        return false;
    }
    let Some(name) = url.path().strip_prefix('/') else {
        return false;
    };
    let Some(suffix) = name.strip_prefix(DISPOSABLE_DATABASE_MARKER) else {
        return false;
    };
    suffix.is_empty()
        || (name.len() <= 63
            && suffix.strip_prefix('_').is_some_and(|shard| {
                shard
                    .as_bytes()
                    .first()
                    .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                    && shard
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
            }))
}

fn env_flag(name: &str) -> bool {
    std::env::var(name).is_ok_and(|value| {
        let value = value.trim();
        !value.is_empty() && value != "0" && !value.eq_ignore_ascii_case("false")
    })
}

#[cfg(test)]
mod tests {
    use super::resolve;

    const URL: &str = "postgresql://user:pass@127.0.0.1:5432/muriarc_test";

    #[test]
    fn configured_disposable_url_runs_whether_or_not_required() {
        for required in [false, true] {
            assert_eq!(
                resolve(Some(URL.to_owned()), required),
                Ok(Some(URL.to_owned()))
            );
        }
    }

    #[test]
    fn missing_url_skips_locally_but_fails_when_required() {
        assert_eq!(resolve(None, false), Ok(None));
        assert_eq!(resolve(Some("  ".to_owned()), false), Ok(None));
        assert!(resolve(None, true).is_err());
        assert!(resolve(Some(String::new()), true).is_err());
    }

    #[test]
    fn named_test_shards_and_connection_options_are_preserved() {
        let url = "postgres://local.invalid/muriarc_test_worker_7?sslmode=require";
        assert_eq!(resolve(Some(url.into()), true), Ok(Some(url.into())));
        for (name_len, accepted) in [(63, true), (64, false)] {
            let shard = "7".repeat(name_len - "muriarc_test_".len());
            let url = format!("postgres://local.invalid/muriarc_test_{shard}");
            assert_eq!(resolve(Some(url), true).is_ok(), accepted);
        }
    }

    #[test]
    fn only_an_explicit_unambiguous_test_database_path_is_accepted() {
        for url in [
            "not a URL",
            "https://local.invalid/muriarc_test",
            "postgres://muriarc_test:fixture-password@local.invalid/other",
            "postgres://local.invalid/other?application_name=muriarc_test",
            "postgres://local.invalid/?dbname=muriarc_test",
            "postgres://local.invalid/muriarc_test?dbname=other",
            "postgres://local.invalid/muriarc_test?dbname=muriarc_test",
            "postgres://local.invalid/muriarc_test/extra",
            "postgres://local.invalid/muriarc_test_",
            "postgres://local.invalid/muriarc_test__",
            "postgres://local.invalid/muriarc_test_Worker",
            "postgres://local.invalid/muriarc_tester",
        ] {
            for required in [false, true] {
                let error = resolve(Some(url.into()), required).unwrap_err();
                assert!(!error.contains(url));
                assert!(!error.contains("fixture-password"));
            }
        }
    }
}
