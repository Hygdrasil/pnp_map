use crate::maps::{MapState, UnsyncedMaps};
use rocket::tokio::{fs, sync::Mutex, task};
use serde_json::{Value, json};
use std::collections::HashMap;

pub async fn load_maps_state() -> UnsyncedMaps {
    let Ok(data) = fs::read_to_string("maps_state.json").await else {
        return UnsyncedMaps::new();
    };
    let Ok(mut value) = serde_json::from_str::<Value>(&data) else {
        return UnsyncedMaps::new();
    };

    migrate_legacy_initiative(&mut value);
    serde_json::from_value::<HashMap<String, MapState>>(value)
        .map(UnsyncedMaps::from)
        .unwrap_or_else(|_| UnsyncedMaps::new())
}

fn migrate_legacy_initiative(value: &mut Value) {
    let Some(maps) = value.as_object_mut() else {
        return;
    };

    for map_state in maps.values_mut() {
        let tokens = map_state
            .get("tokens")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let Some(old_order) = map_state
            .get("initiative")
            .and_then(Value::as_array)
            .cloned()
        else {
            continue;
        };

        let mut migrated_order = Vec::new();
        for entry in old_order {
            if entry.get("token_id").is_some() {
                migrated_order.push(entry);
                continue;
            }

            let Some(image_path) = entry.get("image").and_then(Value::as_str) else {
                continue;
            };
            let initiative = entry.get("initiative").cloned().unwrap_or(json!(0));
            for token in tokens
                .iter()
                .filter(|token| token.get("path").and_then(Value::as_str) == Some(image_path))
            {
                if let Some(token_id) = token.get("id") {
                    migrated_order.push(json!({
                        "token_id": token_id,
                        "initiative": initiative.clone(),
                    }));
                }
            }
        }

        if let Some(map_state) = map_state.as_object_mut() {
            map_state.insert("initiative".to_string(), Value::Array(migrated_order));
        }
    }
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
