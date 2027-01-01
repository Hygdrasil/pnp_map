//! State management for the GM: overview, backup/restore, PC tokens and clearing maps.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};

use rocket::State;
use rocket::data::{Data, ToByteUnit};
use rocket::http::{Header, Status};
use rocket::serde::{Serialize, json::Json};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use crate::db::{parse_maps_state, store_maps_state, write_maps_state};
use crate::maps::{MapState, STATE_VERSION, UnsyncedMaps, is_token_image};
use crate::tokens::{Stats, Token};
use crate::{
    ActiveMap, ActiveMovements, ClientBroadcast, ClientUpdate, InitiativeSelection, Maps,
    map_cleanup, normalize_token_paths,
};

const STATE_FILE: &str = "maps_state.json";
const VERSION_FILE: &str = "state_version";
const MAPS_DIR: &str = "static/images/maps";
const FOG_DIR: &str = "static/images/fog";
const PLAYERS_DIR: &str = "static/images/token/players";
const UPLOADS_DIR: &str = "static/images/token/uploads";
/// Directories which are part of a backup and replaced as a whole on restore.
const BACKUP_DIRS: [&str; 4] = [MAPS_DIR, FOG_DIR, PLAYERS_DIR, UPLOADS_DIR];
/// Derived from the maps, so they are rebuilt instead of backed up.
const CACHE_DIRS: [&str; 2] = ["static/images/maps_resized", "static/images/maps_token"];

const MAX_TOKEN_MIB: u64 = 30;
const MAX_BACKUP_MIB: u64 = 512;
const MAX_UNPACKED_BYTES: u64 = 2 * 1024 * 1024 * 1024;

#[derive(Serialize)]
pub struct MapSummary {
    name: String,
    has_image: bool,
    has_state: bool,
    active: bool,
    tokens: usize,
    draws: usize,
}

#[derive(Serialize)]
pub struct Overview {
    maps: Vec<MapSummary>,
    players: Vec<String>,
}

#[derive(Responder)]
#[response(status = 200, content_type = "application/zip")]
pub struct BackupResponse {
    archive: Vec<u8>,
    disposition: Header<'static>,
}

type Failure = (Status, String);

fn internal(error: impl std::fmt::Display) -> Failure {
    eprintln!("State management failed: {error}");
    (Status::InternalServerError, error.to_string())
}

fn invalid(message: impl Into<String>) -> Failure {
    (Status::BadRequest, message.into())
}

/// A single path component which is not hidden.
fn is_plain_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\', '\0'])
}

/// Sorted names of the regular, non hidden files of a directory.
fn file_names(dir: &str) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        if let Ok(name) = entry.file_name().into_string()
            && is_plain_name(&name)
        {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

fn player_names() -> io::Result<Vec<String>> {
    let mut names = file_names(PLAYERS_DIR)?;
    names.retain(|name| is_token_image(Path::new(name)));
    Ok(names)
}

fn player_token_path(name: &str) -> String {
    format!("images/token/players/{name}")
}

/// Make every connected client reload the active map.
async fn reload_clients(
    active_map: &ActiveMap,
    maps: &Maps,
    selection: &InitiativeSelection,
    broadcast: &ClientBroadcast,
) {
    let map_name = active_map.lock().await.clone();
    let initiative = maps
        .lock()
        .await
        .access(&map_name, |map_state| map_state.initiative.clone())
        .await;
    let selected = *selection.lock().await;
    for update in [
        ClientUpdate::Background(map_name),
        ClientUpdate::Initiative(initiative),
        ClientUpdate::InitiativeTokenSelected(selected),
    ] {
        match serde_json::to_string(&update) {
            Ok(message) => {
                let _ = broadcast.send(message);
            }
            Err(error) => eprintln!("Failed to serialize reload message: {error}"),
        }
    }
    // `access` may have created a fresh state for the active map.
    store_maps_state(maps).await;
}

#[get("/state")]
pub async fn overview(
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
) -> Result<Json<Overview>, Failure> {
    let images = file_names(MAPS_DIR).map_err(internal)?;
    let active = active_map.lock().await.clone();
    let maps = maps.lock().await;
    let names: BTreeSet<&String> = images.iter().chain(maps.inner().keys()).collect();
    let summaries = names
        .into_iter()
        .map(|name| {
            let state = maps.inner().get(name);
            MapSummary {
                name: name.clone(),
                has_image: images.contains(name),
                has_state: state.is_some(),
                active: *name == active,
                tokens: state.map_or(0, |state| state.tokens.len()),
                draws: state.map_or(0, |state| state.draws.len()),
            }
        })
        .collect();
    Ok(Json(Overview {
        maps: summaries,
        players: player_names().map_err(internal)?,
    }))
}

/// Drop the state of one map (or all of them). It is recreated on next access
/// with fresh fog, no drawings and the current PC tokens.
async fn clear_states(maps: &Maps, map_name: Option<&str>) -> Result<(), Failure> {
    let mut maps_guard = maps.lock().await;
    let states = maps_guard.inner_mut();
    let removed: Vec<MapState> = match map_name {
        Some(name) => vec![
            states
                .remove(name)
                .ok_or((Status::NotFound, format!("No state for map {name}")))?,
        ],
        None => states.drain().map(|(_, state)| state).collect(),
    };
    for state in removed {
        if let Err(error) = fs::remove_file(&state.fog.path) {
            eprintln!("Could not remove fog {}: {error}", state.fog.path);
        }
    }
    Ok(())
}

#[post("/clear?<map>")]
pub async fn clear(
    map: Option<&str>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Failure> {
    {
        let mut movements = movements.lock().await;
        let active = active_map.lock().await;
        clear_states(maps, map).await?;
        if map.is_none_or(|name| name == active.as_str()) {
            movements.clear();
            *selection.lock().await = None;
        }
    }
    store_maps_state(maps).await;
    reload_clients(active_map, maps, selection, client_broadcast).await;
    Ok(())
}

/// Delete a map with its state, fog and resized copies. Tokens stay, as other
/// maps may use them.
#[delete("/maps/<name>")]
pub async fn delete_map(
    name: &str,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Failure> {
    if !is_plain_name(name) {
        return Err(invalid("Not a map name"));
    }
    {
        let mut movements = movements.lock().await;
        let mut active = active_map.lock().await;
        let images = file_names(MAPS_DIR).map_err(internal)?;
        let has_image = images.iter().any(|image| image == name);
        if !has_image && !maps.lock().await.inner().contains_key(name) {
            return Err((Status::NotFound, format!("No map named {name}")));
        }
        if active.as_str() == name {
            // The clients need a map to show.
            let next = images.into_iter().find(|image| image != name).ok_or((
                Status::Conflict,
                "Upload another map before deleting the only one".to_string(),
            ))?;
            *active = next;
            movements.clear();
            *selection.lock().await = None;
        }
        if has_image {
            fs::remove_file(Path::new(MAPS_DIR).join(name)).map_err(internal)?;
        }
        for dir in CACHE_DIRS {
            match fs::remove_file(Path::new(dir).join(name)) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => {
                    return Err(internal(error));
                }
                _ => {}
            }
        }
        if let Some(state) = maps.lock().await.inner_mut().remove(name)
            && let Err(error) = fs::remove_file(&state.fog.path)
        {
            eprintln!("Could not remove fog {}: {error}", state.fog.path);
        }
    }
    store_maps_state(maps).await;
    reload_clients(active_map, maps, selection, client_broadcast).await;
    Ok(())
}

/// Put the PC token on every existing map which does not have it yet.
fn place_player(maps: &mut UnsyncedMaps, name: &str) {
    let path = player_token_path(name);
    for state in maps.inner_mut().values_mut() {
        if state.tokens.iter().any(|token| token.path == path) {
            continue;
        }
        let players = state
            .tokens
            .iter()
            .filter(|token| token.path.starts_with("images/token/players/"))
            .count();
        let token = Token {
            path: path.clone(),
            id: Uuid::new_v4(),
            x: (players as f32 * 0.1).min(0.9),
            y: 0.0,
            hidden: false,
            rotation: 0.0,
            size: 1.0,
            stats: Stats::new(),
        };
        state.initiative.insert(token.id);
        state.tokens.push(token);
    }
}

/// Remove the PC token from every map and return the removed token IDs.
fn withdraw_player(maps: &mut UnsyncedMaps, name: &str) -> Vec<Uuid> {
    let path = player_token_path(name);
    let mut removed = Vec::new();
    for state in maps.inner_mut().values_mut() {
        state.tokens.retain(|token| {
            if token.path != path {
                return true;
            }
            state.initiative.remove(token.id);
            removed.push(token.id);
            false
        });
    }
    removed
}

#[post("/players?<name>", data = "<file>")]
pub async fn add_player(
    name: &str,
    file: Data<'_>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Failure> {
    let bytes = file
        .open(MAX_TOKEN_MIB.mebibytes())
        .into_bytes()
        .await
        .map_err(internal)?;
    if !bytes.is_complete() {
        return Err((
            Status::PayloadTooLarge,
            format!("Token images are limited to {MAX_TOKEN_MIB} MiB"),
        ));
    }
    let format = image::guess_format(&bytes).map_err(|_| invalid("Not an image"))?;
    image::load_from_memory(&bytes).map_err(|_| invalid("Unsupported or broken image"))?;
    let turned = crate::upright::upright(&bytes)
        .map_err(|_| invalid("Unsupported or broken image"))?;

    let stem: String = Path::new(name)
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    if stem.is_empty() {
        return Err(invalid("The token needs a name"));
    }
    let file_name = format!("{stem}.{}", format.extensions_str()[0]);
    if !is_token_image(Path::new(&file_name)) {
        return Err(invalid("Use a png, jpg, webp, bmp or gif image"));
    }

    {
        let mut maps = maps.lock().await;
        fs::create_dir_all(PLAYERS_DIR).map_err(internal)?;
        let mut target =
            fs::File::create_new(Path::new(PLAYERS_DIR).join(&file_name)).map_err(|error| {
                match error.kind() {
                    io::ErrorKind::AlreadyExists => (
                        Status::Conflict,
                        format!("A PC token named {file_name} already exists"),
                    ),
                    _ => internal(error),
                }
            })?;
        target.write_all(turned.as_deref().unwrap_or(&bytes)).map_err(internal)?;
        place_player(&mut maps, &file_name);
    }
    store_maps_state(maps).await;
    reload_clients(active_map, maps, selection, client_broadcast).await;
    Ok(())
}

#[delete("/players/<name>")]
pub async fn remove_player(
    name: &str,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Failure> {
    if !player_names().map_err(internal)?.iter().any(|n| n == name) {
        return Err((Status::NotFound, format!("No PC token named {name}")));
    }
    {
        let mut movements = movements.lock().await;
        let mut maps = maps.lock().await;
        fs::remove_file(Path::new(PLAYERS_DIR).join(name)).map_err(internal)?;
        let removed = withdraw_player(&mut maps, name);
        movements.retain(|token_id, _| !removed.iter().any(|id| id.to_string() == *token_id));
        let mut selected = selection.lock().await;
        if selected.is_some_and(|id| removed.contains(&id)) {
            *selected = None;
        }
    }
    store_maps_state(maps).await;
    reload_clients(active_map, maps, selection, client_broadcast).await;
    Ok(())
}

fn create_archive(maps: &HashMap<String, MapState>) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default();

    archive.start_file(VERSION_FILE, options)?;
    write!(archive, "{STATE_VERSION}")?;
    archive.start_file(STATE_FILE, options)?;
    archive.write_all(&serde_json::to_vec(maps)?)?;

    // The fog in memory is newer than the file, which is saved in the background.
    for state in maps.values() {
        let mut png = Vec::new();
        state
            .fog
            .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)?;
        archive.start_file(state.fog.path.as_str(), options)?;
        archive.write_all(&png)?;
    }

    for dir in [MAPS_DIR, PLAYERS_DIR, UPLOADS_DIR] {
        // Token hashes may contain '/', so uploads can be nested.
        let mut pending = vec![PathBuf::from(dir)];
        while let Some(current) = pending.pop() {
            let entries = match fs::read_dir(&current) {
                Ok(entries) => entries,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error.into()),
            };
            for entry in entries {
                let path = entry?.path();
                if path.is_dir() {
                    pending.push(path);
                    continue;
                }
                let Some(name) = path.to_str() else {
                    continue;
                };
                if !is_backup_path(name) {
                    continue;
                }
                archive.start_file(name, options)?;
                io::copy(&mut fs::File::open(&path)?, &mut archive)?;
            }
        }
    }
    Ok(archive.finish()?.into_inner())
}

#[get("/backup")]
pub async fn backup(maps: &State<Maps>) -> Result<BackupResponse, Failure> {
    let maps = maps.lock().await;
    let archive = create_archive(maps.inner()).map_err(internal)?;
    let seconds = crate::unix_time_ms() / 1000;
    Ok(BackupResponse {
        archive,
        disposition: Header::new(
            "Content-Disposition",
            format!("attachment; filename=\"pnp_map-backup-{seconds}.zip\""),
        ),
    })
}

/// Whether a zip entry may be written: a file below one of the backup directories,
/// without any `..`, absolute or hidden components.
fn is_backup_path(name: &str) -> bool {
    BACKUP_DIRS.iter().any(|dir| {
        name.strip_prefix(dir)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(|rest| rest.split('/').all(is_plain_name))
    })
}

/// The map state of a backup cannot be used, but its images still can.
fn incompatible(reason: &str) -> Failure {
    (Status::Conflict, reason.to_string())
}

/// Unpack a backup into `staging`, rejecting anything which does not belong into one.
/// Returns the map state to load, which is empty if only the images are wanted.
fn unpack_archive(bytes: &[u8], staging: &Path, images_only: bool) -> Result<String, Failure> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid("Not a zip archive"))?;
    let mut remaining = MAX_UNPACKED_BYTES;
    let mut state = None;
    let mut version = None;

    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|error| invalid(format!("Broken archive: {error}")))?;
        if entry.is_dir() {
            continue;
        }
        let name = entry
            .name()
            .map_err(|error| invalid(format!("Broken archive: {error}")))?
            .into_owned();
        if name != STATE_FILE && name != VERSION_FILE && !is_backup_path(&name) {
            return Err(invalid(format!("Unexpected file in archive: {name}")));
        }
        let mut content = Vec::new();
        entry
            .take(remaining + 1)
            .read_to_end(&mut content)
            .map_err(|error| invalid(format!("Broken archive: {error}")))?;
        remaining = remaining
            .checked_sub(content.len() as u64)
            .ok_or_else(|| invalid("The unpacked backup is too large"))?;

        if name == STATE_FILE {
            state = Some(content);
        } else if name == VERSION_FILE {
            version = String::from_utf8(content).ok();
        } else if !(images_only && Path::new(&name).starts_with(FOG_DIR)) {
            let target = staging.join(&name);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(internal)?;
            }
            fs::write(target, content).map_err(internal)?;
        }
    }
    let state = state.ok_or_else(|| invalid("Not a pnp_map backup: maps_state.json is missing"))?;
    if images_only {
        return Ok("{}".to_string());
    }
    if version.and_then(|version| version.trim().parse().ok()) != Some(STATE_VERSION) {
        return Err(incompatible(
            "The backup was made with a different map state version",
        ));
    }

    // Fog is read from and later written to these paths, so check them before loading.
    let broken = || incompatible("The map state of the backup cannot be read");
    let state = String::from_utf8(state).map_err(|_| broken())?;
    let value: serde_json::Value = serde_json::from_str(&state).map_err(|_| broken())?;
    for map_state in value.as_object().ok_or_else(broken)?.values() {
        let fog = map_state.get("fog").and_then(|fog| fog.as_str());
        let valid = fog.is_some_and(|fog| {
            fog.strip_prefix(FOG_DIR)
                .and_then(|rest| rest.strip_prefix('/'))
                .is_some_and(|rest| is_plain_name(rest) && rest.ends_with(".png"))
                && staging.join(fog).is_file()
        });
        if !valid {
            return Err(incompatible(
                "The backup has a missing or invalid fog image",
            ));
        }
    }
    Ok(state)
}

/// Move `from` to `to` if it exists.
fn move_dir(from: &Path, to: &Path) -> io::Result<()> {
    if !from.exists() {
        return Ok(());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(from, to)
}

/// Swap the unpacked directories in and load the state. On failure the old
/// directories are put back.
fn swap_in(staging: &Path, state: &str) -> Result<UnsyncedMaps, Failure> {
    let previous = staging.join("previous");
    let mut swapped = Vec::new();
    let result = (|| {
        for dir in BACKUP_DIRS {
            move_dir(Path::new(dir), &previous.join(dir)).map_err(internal)?;
            swapped.push(dir);
            move_dir(&staging.join(dir), Path::new(dir)).map_err(internal)?;
            fs::create_dir_all(dir).map_err(internal)?;
        }
        // Loading reads the fog images, which are in place now.
        parse_maps_state(state).map_err(|error| {
            eprintln!("Failed to load the map state of a backup: {error}");
            incompatible("The map state of the backup cannot be read")
        })
    })();

    if result.is_err() {
        for dir in swapped {
            let restored = (|| {
                if Path::new(dir).exists() {
                    fs::remove_dir_all(dir)?;
                }
                move_dir(&previous.join(dir), Path::new(dir))
            })();
            if let Err(error) = restored {
                // Keep the staging directory, it holds the only copy.
                return Err(internal(format!(
                    "Could not put back {dir}, see {}: {error}",
                    previous.display()
                )));
            }
        }
    }
    result
}

/// Replace the current state with a backup. With `images_only`, its maps and tokens
/// are restored and every map starts with a cleared state. A backup whose map state
/// cannot be used is answered with `409 Conflict`, so the client can offer that.
#[post("/restore?<images_only>", data = "<file>")]
pub async fn restore(
    images_only: Option<bool>,
    file: Data<'_>,
    active_map: &State<ActiveMap>,
    maps: &State<Maps>,
    movements: &State<ActiveMovements>,
    selection: &State<InitiativeSelection>,
    client_broadcast: &State<ClientBroadcast>,
) -> Result<(), Failure> {
    let bytes = file
        .open(MAX_BACKUP_MIB.mebibytes())
        .into_bytes()
        .await
        .map_err(internal)?;
    if !bytes.is_complete() {
        return Err((
            Status::PayloadTooLarge,
            format!("Backups are limited to {MAX_BACKUP_MIB} MiB"),
        ));
    }

    // Next to the images, so that directories can be renamed into place.
    let staging = PathBuf::from(format!("static/.restore-{}", Uuid::new_v4()));
    let state = match unpack_archive(&bytes, &staging, images_only.unwrap_or(false)) {
        Ok(state) => state,
        Err(error) => {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };

    {
        let mut movements = movements.lock().await;
        let mut active = active_map.lock().await;
        let mut maps = maps.lock().await;
        let mut restored = match swap_in(&staging, &state) {
            Ok(restored) => restored,
            Err((status, message)) => {
                if status != Status::InternalServerError {
                    let _ = fs::remove_dir_all(&staging);
                }
                return Err((status, message));
            }
        };
        normalize_token_paths(&mut restored);
        write_maps_state(restored.inner()).await;
        *maps = restored;

        movements.clear();
        *selection.lock().await = None;
        if !Path::new(MAPS_DIR).join(active.as_str()).is_file()
            && let Some(first) = file_names(MAPS_DIR).map_err(internal)?.into_iter().next()
        {
            *active = first;
        }
        for dir in CACHE_DIRS {
            if Path::new(dir).exists() {
                fs::remove_dir_all(dir).map_err(internal)?;
            }
        }
        if let Err(error) = fs::remove_dir_all(&staging) {
            eprintln!("Could not remove {}: {error}", staging.display());
        }
    }
    map_cleanup()
        .await
        .map_err(|status| (status, "Restored, but thumbnails failed".to_string()))?;
    reload_clients(active_map, maps, selection, client_broadcast).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_paths_stay_inside_the_backup_directories() {
        assert!(is_backup_path("static/images/maps/cave.png"));
        assert!(is_backup_path("static/images/token/uploads/ab/cd.png"));
        for name in [
            "static/images/maps",
            "static/images/maps/",
            "static/images/maps/../../../src/main.rs",
            "static/images/maps/.hidden",
            "static/images/maps//etc/passwd",
            "static/images/maps\\..\\x",
            "static/page/index.html",
            "/static/images/maps/cave.png",
            "maps_state.json",
        ] {
            assert!(!is_backup_path(name), "{name}");
        }
    }
}
