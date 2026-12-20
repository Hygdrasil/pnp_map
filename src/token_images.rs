use image::imageops::{self, FilterType};
use image::{Rgba, RgbaImage};
use rocket::http::Status;
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

use crate::tokens::Token;

const TOKEN_IMAGE_SIZE: u32 = 280;
const BORDER_SIZE: i32 = 6;
const STRIPE_LENGTH: f32 = 12.0;
const SOURCE_IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "bmp", "gif"];

pub fn create_initiative_order_image(
    ordered_tokens: &[String],
    background_color: Rgba<u8>,
    width: u32,
    height: u32,
) -> Result<RgbaImage, image::ImageError> {
    let mut output = RgbaImage::from_pixel(width, height, background_color);

    let mut seen_paths = HashSet::new();
    let mut token_images = Vec::new();
    let max_token_height = height.saturating_sub(48).max(1);

    for token in ordered_tokens {
        let relative_path = Path::new(token.trim_start_matches('/'));
        if relative_path.strip_prefix("images/token").is_err()
            || relative_path
                .components()
                .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
        {
            continue;
        }
        if !seen_paths.insert(token.as_str()) {
            continue;
        }

        let token_path = if relative_path.starts_with("images/token/processed") {
            original_token_variant(relative_path).ok_or_else(|| {
                image::ImageError::IoError(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!(
                        "original token image not found for {}",
                        relative_path.display()
                    ),
                ))
            })?
        } else {
            Path::new("static").join(relative_path)
        };
        let source = image::open(token_path)?.into_rgba8();
        let scale = (max_token_height as f64 / source.width() as f64)
            .min(max_token_height as f64 / source.height() as f64);
        let token_width = ((source.width() as f64 * scale).round() as u32).max(1);
        let token_height = ((source.height() as f64 * scale).round() as u32).max(1);
        token_images.push((source, token_width, token_height));
    }

    if token_images.is_empty() {
        return Ok(output);
    }

    let width_sum: u64 = token_images
        .iter()
        .map(|(_, width, _)| u64::from(*width))
        .sum();
    let count = token_images.len() as u64;
    const MIN_GAP: u64 = 24;
    let requested_gaps = MIN_GAP * (count + 1);
    let horizontal_scale = if width_sum + requested_gaps > u64::from(width) {
        let available_width = u64::from(width).saturating_sub(requested_gaps);
        available_width as f64 / width_sum as f64
    } else {
        1.0
    };

    let mut resized_tokens = Vec::with_capacity(token_images.len());
    let mut total_width = 0u64;
    for (source, token_width, token_height) in token_images {
        let scaled_width = ((token_width as f64 * horizontal_scale).round() as u32).max(1);
        let scaled_height = ((token_height as f64 * horizontal_scale).round() as u32).max(1);
        total_width += u64::from(scaled_width);
        let resized = imageops::resize(&source, scaled_width, scaled_height, FilterType::Lanczos3);
        resized_tokens.push(resized);
    }

    let gap = (f64::from(width) - total_width as f64) / (resized_tokens.len() as f64 + 1.0);
    let mut preceding_width = 0u64;
    for (index, token) in resized_tokens.iter().enumerate() {
        let x = (gap * (index as f64 + 1.0) + preceding_width as f64).round() as i64;
        let y = (height.saturating_sub(token.height()) / 2) as i64;
        imageops::overlay(&mut output, token, x, y);
        preceding_width += u64::from(token.width());
    }

    Ok(output)
}

fn original_token_variant(relative_path: &Path) -> Option<PathBuf> {
    let processed_relative_path =
        relative_path.strip_prefix("images/token/processed").ok()?;
    let original_stem = processed_relative_path.file_stem()?.to_str()?;
    let original_parent = processed_relative_path
        .parent()
        .unwrap_or_else(|| Path::new(""));

    SOURCE_IMAGE_EXTENSIONS.iter().find_map(|extension| {
        let original_path = Path::new("static")
            .join("images/token")
            .join(original_parent)
            .join(format!("{original_stem}.{extension}"));
        original_path.is_file().then_some(original_path)
    })
}

pub fn ensure_processed(source_path: &str) -> Result<String, Status> {
    let source_path = Path::new(source_path.trim_start_matches('/'));
    let token_root = Path::new("images/token");
    let relative_path = source_path
        .strip_prefix(token_root)
        .map_err(|_| Status::BadRequest)?;

    if relative_path
        .components()
        .any(|component| matches!(component, Component::ParentDir | Component::RootDir))
    {
        return Err(Status::BadRequest);
    }

    let original_file = Path::new("static").join(source_path);
    if source_path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("gif"))
        && original_file.is_file()
    {
        return source_path
            .to_str()
            .map(str::to_string)
            .ok_or(Status::InternalServerError);
    }

    if relative_path.starts_with("processed") {
        let processed_path = source_path
            .to_str()
            .ok_or(Status::InternalServerError)?
            .to_string();
        if Path::new("static").join(source_path).is_file() {
            return Ok(processed_path);
        }

        let original_relative_path = relative_path
            .strip_prefix("processed")
            .map_err(|_| Status::NotFound)?;
        let original_stem = original_relative_path
            .file_stem()
            .ok_or(Status::NotFound)?
            .to_str()
            .ok_or(Status::NotFound)?;
        let original_parent = original_relative_path
            .parent()
            .unwrap_or_else(|| Path::new(""));

        for extension in SOURCE_IMAGE_EXTENSIONS {
            let original_path = Path::new("images/token")
                .join(original_parent)
                .join(format!("{original_stem}.{extension}"));
            if Path::new("static").join(&original_path).is_file() {
                return ensure_processed(
                    original_path.to_str().ok_or(Status::InternalServerError)?,
                );
            }
        }

        return Err(Status::NotFound);
    }

    if !original_file.is_file() {
        return Err(Status::NotFound);
    }

    let mut processed_relative_path = PathBuf::from("images/token/processed").join(relative_path);
    processed_relative_path.set_extension("png");
    let processed_path = Path::new("static").join(&processed_relative_path);

    if !processed_path.is_file() {
        let image = image::open(&original_file).map_err(|_| Status::BadRequest)?;
        let processed = add_token_border(image.to_rgba8());
        let parent = processed_path.parent().ok_or(Status::InternalServerError)?;
        std::fs::create_dir_all(parent).map_err(|_| Status::InternalServerError)?;
        processed
            .save_with_format(&processed_path, image::ImageFormat::Png)
            .map_err(|_| Status::InternalServerError)?;
    }

    processed_relative_path
        .to_str()
        .map(str::to_string)
        .ok_or(Status::InternalServerError)
}

fn add_token_border(source: RgbaImage) -> RgbaImage {
    let inner_size = TOKEN_IMAGE_SIZE - (BORDER_SIZE as u32 * 2);
    let scale =
        (inner_size as f64 / source.width() as f64).min(inner_size as f64 / source.height() as f64);
    let width = ((source.width() as f64 * scale).round() as u32).clamp(1, inner_size);
    let height = ((source.height() as f64 * scale).round() as u32).clamp(1, inner_size);
    let resized = imageops::resize(&source, width, height, FilterType::Lanczos3);

    let mut output = RgbaImage::new(TOKEN_IMAGE_SIZE, TOKEN_IMAGE_SIZE);
    let offset_x = ((TOKEN_IMAGE_SIZE - width) / 2) as i64;
    let offset_y = ((TOKEN_IMAGE_SIZE - height) / 2) as i64;
    imageops::overlay(&mut output, &resized, offset_x, offset_y);

    let source_alpha: Vec<bool> = output.pixels().map(|pixel| pixel[3] > 0).collect();
    let canvas_size = TOKEN_IMAGE_SIZE as i32;
    let center = TOKEN_IMAGE_SIZE as f32 / 2.0;
    for y in 0..canvas_size {
        for x in 0..canvas_size {
            let index = (y as u32 * TOKEN_IMAGE_SIZE + x as u32) as usize;
            if source_alpha[index] {
                continue;
            }

            let mut nearest_distance = BORDER_SIZE + 1;
            'distance: for distance in 1..=BORDER_SIZE {
                for dy in -distance..=distance {
                    for dx in -distance..=distance {
                        if dx.abs().max(dy.abs()) != distance {
                            continue;
                        }
                        let neighbor_x = x + dx;
                        let neighbor_y = y + dy;
                        if neighbor_x < 0
                            || neighbor_y < 0
                            || neighbor_x >= canvas_size
                            || neighbor_y >= canvas_size
                        {
                            continue;
                        }
                        let neighbor_index =
                            (neighbor_y as u32 * TOKEN_IMAGE_SIZE + neighbor_x as u32) as usize;
                        if source_alpha[neighbor_index] {
                            nearest_distance = distance;
                            break 'distance;
                        }
                    }
                }
            }

            if nearest_distance <= BORDER_SIZE {
                let angle = (y as f32 - center).atan2(x as f32 - center);
                let arc_position = (angle + std::f32::consts::PI) * center;
                let stripe = (arc_position / STRIPE_LENGTH).floor() as i32;
                let color = if stripe % 2 == 0 {
                    Rgba([255, 255, 255, 255])
                } else {
                    Rgba([0, 0, 0, 255])
                };
                output.put_pixel(x as u32, y as u32, color);
            }
        }
    }

    output
}
