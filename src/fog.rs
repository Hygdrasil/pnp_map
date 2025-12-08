use image::{Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Point {
    x: f32,
    y: f32,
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

pub struct Fog {
    fog: RgbaImage,
    pub path: String,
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
            fog.save(&self.path).map_err(|_| ())?;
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
        fog.save(&self.path).map_err(|_| ())?;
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

    pub fn write_to<W: std::io::Write + std::io::Seek>(
        &self,
        writer: &mut W,
        format: image::ImageFormat,
    ) -> Result<(), image::ImageError> {
        self.fog.write_to(writer, format)
    }
}
