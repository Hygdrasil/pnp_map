use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use uuid::Uuid;

use crate::fog::Fog;
use crate::settings;
use crate::tokens::Token;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub enum DrawMode {
    Brush,
    Erase,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Draw {
    pub color: [u32; 3],
    pub width: u32,
    pub points: Vec<[f32; 2]>,
    pub mode: DrawMode,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Initiative {
    pub image: String,
    pub initiative: u8,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct InitiativeOrder(Vec<Initiative>);

impl InitiativeOrder {
    pub fn new() -> Self {
        InitiativeOrder(Vec::new())
    }

    pub fn insert(&mut self, path: &str) {
        if !self
            .0
            .iter()
            .any(|path_initiative| path_initiative.image == path)
        {
            self.0.push(Initiative {
                image: path.to_string(),
                initiative: 0,
            });

            self.sort();
        }
    }

    fn sort(&mut self) {
        self.0.sort_by(|a, b| b.initiative.cmp(&a.initiative));
    }

    pub fn update(&mut self, initialitve: &Initiative) {
        if let Some(existing) = self.0.iter_mut().find(|i| i.image == initialitve.image) {
            existing.initiative = initialitve.initiative;
        } else {
            self.0.push(initialitve.clone());
        }
        self.sort();
    }

    pub fn remove(&mut self, image: &str) {
        self.0.retain(|initiative| initiative.image != image);
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct MapState {
    pub tokens: Vec<Token>, // Stores token information
    pub token_size: u32,
    pub grid_active: bool,
    pub fog: Fog,
    pub fog_enabled: bool,
    pub draws: Vec<Draw>, // maybe a list would be better, but we will see how it performs with a vector first
    pub initiative: InitiativeOrder,
}

#[derive(Serialize, Deserialize)]
pub struct UnsyncedMaps(HashMap<String, MapState>);

impl UnsyncedMaps {
    pub fn new() -> Self {
        UnsyncedMaps(HashMap::new())
    }

    pub fn inner(&self) -> &HashMap<String, MapState> {
        &self.0
    }

    pub fn inner_mut(&mut self) -> &mut HashMap<String, MapState> {
        &mut self.0
    }

    pub fn from(maps: HashMap<String, MapState>) -> Self {
        UnsyncedMaps(maps)
    }

    fn insert_if_missing(&mut self, map_name: &str) {
        let maps = &mut self.0;
        if !maps.contains_key(map_name) {
            let player_dir = Path::new("static/images/token/players");
            if !player_dir.exists() {
                std::fs::create_dir_all(player_dir).expect("Failed to create players directory");
            }
            let mut tokens = Vec::new();
            let mut initiative = InitiativeOrder::new();
            let mut x = 0.0;
            for entry in std::fs::read_dir(player_dir)
                .expect("Failed to read players directory")
                .flatten()
            {
                if !entry
                    .file_type()
                    .map(|file_type| file_type.is_file())
                    .unwrap_or(false)
                {
                    continue;
                }
                let extension = entry
                    .path()
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .unwrap_or_default()
                    .to_ascii_lowercase();
                if !matches!(
                    extension.as_str(),
                    "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif"
                ) {
                    continue;
                }
                let source_path = Path::new("images/token/players").join(entry.file_name());
                let path = crate::token_images::ensure_processed(
                    source_path
                        .to_str()
                        .expect("Token source path should be valid UTF-8"),
                )
                .expect("Failed to process default token image");
                let token = Token {
                    path: path.clone(),
                    id: Uuid::new_v4(),
                    x,
                    y: 0.0,
                    dead: false,
                    hidden: false,
                    rotation: 0.0,
                    size: 1.0,
                };
                x += 0.1;
                tokens.push(token);
                initiative.insert(&path);
            }
            maps.insert(
                map_name.to_string(),
                MapState {
                    tokens,
                    token_size: 50,
                    grid_active: true,
                    fog: Fog::from_background(map_name, settings::FOG_RESOLUTION_REDUCTION, 200),
                    fog_enabled: true,
                    draws: Vec::new(),
                    initiative: initiative,
                },
            );
        }
    }

    pub async fn access<F, R>(&mut self, active_map_name: &str, f: F) -> R
    where
        F: FnOnce(&MapState) -> R,
    {
        self.insert_if_missing(active_map_name);
        f(self
            .0
            .get(active_map_name)
            .expect("MapState should have been inserted"))
    }

    pub async fn access_mut<F, R>(&mut self, active_map_name: &str, f: F) -> R
    where
        F: FnOnce(&mut MapState) -> R,
    {
        self.insert_if_missing(active_map_name);
        f(self
            .0
            .get_mut(active_map_name)
            .expect("MapState should have been inserted"))
    }
}
