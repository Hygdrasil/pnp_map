use image::{GenericImageView, Rgba, RgbaImage};
use rocket::tokio;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Area {
    start: Point,
    end: Point,
}

#[derive(PartialEq)]
pub enum Modification {
    Changed,
    UnChanged,
}

struct BlockingFog {
    fog: RgbaImage,
}

pub struct Fog {
    blocking_fog: std::sync::Arc<std::sync::Mutex<BlockingFog>>,
    pub path: String,
}

impl Serialize for Fog {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        self.path.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for Fog {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let path = String::deserialize(deserializer)?;
        let image = image::open(&path).map_err(serde::de::Error::custom)?;
        Ok(Fog {
            blocking_fog: std::sync::Arc::new(std::sync::Mutex::new(BlockingFog {
                fog: image.to_rgba8(),
            })),
            path,
        })
    }
}

impl Fog {
    async fn unblock<R, F>(&self, f: F) -> R
    where
        F: Send + 'static + FnOnce(&mut BlockingFog, &str) -> R + Send,
        R: Send + 'static,
    {
        tokio::task::spawn_blocking({
            let fog = self.blocking_fog.clone();
            let path = self.path.clone();
            move || {
                let mut fog = fog.lock().unwrap();
                f(&mut fog, &path)
            }
        })
        .await
        .expect("tokio join failed")
    }

    pub async fn clear(&self, area: &Area) -> Result<Modification, ()> {
        let area = area.clone();
        self.unblock(move |fog, path| fog.clear(&area, path)).await
    }

    pub async fn refog(&self) -> Result<(), ()> {
        self.unblock(|fog, path| fog.refog(path)).await
    }

    pub fn from_background(
        background_name: &str,
        background_resolution_reduction: u32,
        backup_resolution: u32,
    ) -> Self {
        Fog {
            blocking_fog: std::sync::Arc::new(std::sync::Mutex::new(BlockingFog::from_background(
                background_name,
                background_resolution_reduction,
                backup_resolution,
            ))),
            path: background_name.to_string(),
        }
    }
}

impl<'de> Deserialize<'de> for BlockingFog {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let path = String::deserialize(deserializer)?;
        let image = image::open(&path).map_err(serde::de::Error::custom)?;
        Ok(BlockingFog {
            fog: image.to_rgba8(),
        })
    }
}

impl BlockingFog {
    pub fn clear(&mut self, area: &Area, path: &str) -> Result<Modification, ()> {
        let fog = &mut self.fog;
        let scaled_start_x = (area.start.x * fog.width() as f32) as u32;
        let scaled_start_y = (area.start.y * fog.height() as f32) as u32;
        let scaled_end_x = (area.end.x * fog.width() as f32) as u32;
        let scaled_end_y = (area.end.y * fog.height() as f32) as u32;

        if scaled_start_x >= fog.width()
            || scaled_start_y > fog.height()
            || scaled_end_x >= fog.width()
            || scaled_end_y > fog.height()
        {
            return Err(());
        }
        let mut change = false;
        let start_x = scaled_start_x.min(scaled_end_x);
        let start_y = scaled_start_y.min(scaled_end_y);
        let end_x = scaled_start_x.max(scaled_end_x);
        let end_y = scaled_start_y.max(scaled_end_y);

        for y in start_y..end_y {
            for x in start_x..end_x {
                if fog.get_pixel(x, y)[3] != 0 {
                    change = true;
                }
                fog.put_pixel(x, y, Rgba([0, 0, 0, 0]));
            }
        }
        println!("Fog changed: {}", change);
        if change {
            fog.save(path).map_err(|_| ())?;
            println!("Fog saved to {}", path);
            Ok(Modification::Changed)
        } else {
            Ok(Modification::UnChanged)
        }
    }

    pub fn refog(&mut self, path: &str) -> Result<(), ()> {
        let fog = &mut self.fog;
        for pixel in fog.pixels_mut() {
            *pixel = Rgba([0, 0, 0, 255]);
        }
        fog.save(path).map_err(|_| ())?;
        Ok(())
    }

    pub fn new(path: &str, width: u32, height: u32) -> Self {
        if let Ok(image) = image::open(path) {
            let resized_image =
                image.resize_exact(width, height, image::imageops::FilterType::Nearest);
            return BlockingFog {
                fog: resized_image.to_rgba8(),
            };
        }
        BlockingFog {
            fog: RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 255])),
        }
    }

    pub fn from_background(
        background_name: &str,
        background_resolution_reduction: u32,
        backup_resolution: u32,
    ) -> Self {
        let mut width = backup_resolution;
        let mut height = backup_resolution;
        match image::open(format!("static/images/maps/{}", background_name)) {
            Ok(image) => {
                (width, height) = image.dimensions();
                width /= background_resolution_reduction;
                height /= background_resolution_reduction;
            }
            Err(e) => {
                eprintln!(
                    "Failed to load image: {}\n will fallback to default size",
                    e
                );
            }
        };
        let fog_path = format!("static/images/fog/{}.png", Uuid::new_v4());
        let fog = BlockingFog::new(&fog_path, width, height);
        fog.fog.save(&fog_path).expect("Failed to save fog image");
        fog
    }
}
