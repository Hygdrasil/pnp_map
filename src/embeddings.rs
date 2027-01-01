use include_dir::{Dir, include_dir};
use rocket::tokio::fs;

static PAGE: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/page");
static JS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/js");
static SELECT_MAP: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/select_map");
static MANAGE: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/manage");
static DEFAULT_MAPS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/images/defaults");
static PLAYERS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/static/images/token/players");
static EMBEDDED_PATHS: [(&str, &Dir<'_>); 6] = [
    ("static/page", &PAGE),
    ("static/js", &JS),
    ("static/select_map", &SELECT_MAP),
    ("static/manage", &MANAGE),
    ("static/images/maps", &DEFAULT_MAPS),
    ("static/images/token/players", &PLAYERS),
];

pub async fn unpack() {
    for (path, dir) in EMBEDDED_PATHS {
        if std::path::Path::new(path).exists() {
            continue;
        }
        println!("Unpacking {path} directory...");
        fs::create_dir_all(path)
            .await
            .unwrap_or_else(|_| panic!("Failed to create {path} directory"));
        dir.extract(path)
            .unwrap_or_else(|_| panic!("Failed to extract {path} directory"));
    }
}
