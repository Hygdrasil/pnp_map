use image::{GenericImageView, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use std::path::Path;
#[cfg(test)]
use ts_rs::TS;
use uuid::Uuid;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[cfg_attr(test, derive(TS))]
#[cfg_attr(test, ts(export))]
pub struct Area {
    start: Point,
    end: Point,
}

#[derive(PartialEq)]
pub enum Modification {
    Changed,
    UnChanged,
}

#[derive(Clone)]
pub struct Fog {
    fog: RgbaImage,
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
            fog: image.to_rgba8(),
            path,
        })
    }
}

impl Fog {
    pub fn clear(&mut self, area: &Area) -> Result<Modification, ()> {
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
            self.non_blocking_save();
            println!("Fog saved to {}", self.path);
            Ok(Modification::Changed)
        } else {
            Ok(Modification::UnChanged)
        }
    }

    pub fn refog(&mut self) -> Result<(), ()> {
        let fog = &mut self.fog;
        for pixel in fog.pixels_mut() {
            *pixel = Rgba([0, 0, 0, 255]);
        }
        self.non_blocking_save();
        Ok(())
    }

    pub fn new(path: &str, width: u32, height: u32) -> Self {
        if let Ok(image) = image::open(path) {
            let resized_image =
                image.resize_exact(width, height, image::imageops::FilterType::Nearest);
            return Fog {
                fog: resized_image.to_rgba8(),
                path: path.to_string(),
            };
        }
        Fog {
            fog: RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 255])),
            path: path.to_string(),
        }
    }

    pub fn from_background(
        background_name: &str,
        background_resolution_reduction: u32,
        backup_resolution: u32,
    ) -> Self {
        let mut width = backup_resolution;
        let mut height = backup_resolution;
        let base_path = Path::new("static/images/maps");
        if !base_path.exists() {
            std::fs::create_dir_all(base_path).expect("Failed to create maps directory");
        }
        match image::open(base_path.join(background_name)) {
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
        let base_path = Path::new("static/images/fog");
        if !base_path.exists() {
            std::fs::create_dir_all(base_path).expect("Failed to create fog directory");
        }
        let fog_path = base_path.join(format!("{}.png", Uuid::new_v4()));
        let fog = Fog::new(fog_path.to_str().unwrap(), width, height);
        fog.fog.save(&fog_path).expect("Failed to save fog image");
        fog
    }

    pub fn write_to<W: std::io::Write + std::io::Seek>(
        &self,
        writer: &mut W,
        format: image::ImageFormat,
    ) -> Result<(), image::ImageError> {
        self.fog.write_to(writer, format)
    }

    fn non_blocking_save(&self) {
        let path = self.path.clone();
        let fog = self.fog.clone();
        std::thread::spawn(move || {
            if let Err(e) = fog.save(&path) {
                eprintln!("Failed to save fog image: {}", e);
            }
        });
    }
}
