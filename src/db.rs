use crate::maps::{MapState, UnsyncedMaps};
use rocket::tokio::{fs, sync::Mutex, task};
use std::collections::HashMap;

pub async fn load_maps_state() -> UnsyncedMaps {
    fs::read_to_string("maps_state.json")
        .await
        .map_err(|_| Err(()))
        .and_then(|data| {
            serde_json::from_str::<HashMap<String, MapState>>(&data).map_err(|_| Err(()))
        })
        .map(UnsyncedMaps::from)
        .unwrap_or_else(|_: Result<UnsyncedMaps, ()>| UnsyncedMaps::new())
}

pub async fn store_maps_state(maps: &Mutex<UnsyncedMaps>) {
    // store to json file
    let maps = (*maps.lock().await.inner()).clone();
    task::spawn(async move {
        let serialized = serde_json::to_string(&maps).expect("Failed to serialize maps state");
        fs::write("maps_state.json", serialized)
            .await
            .expect("Failed to write maps state to file");
    });
}
