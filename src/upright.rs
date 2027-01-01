//! Phones store photos as the sensor saw them and note the rotation in EXIF.
//! Resizing and re-encoding drop that note, so uploads are turned upright first.

use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, ImageResult};
use std::io::Cursor;
use std::path::Path;

/// The re-encoded upright image, or `None` if it needs no turning.
pub fn upright(bytes: &[u8]) -> ImageResult<Option<Vec<u8>>> {
    let reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format()?;
    let format = reader.format();
    let mut decoder = reader.into_decoder()?;
    let orientation = decoder.orientation()?;
    let Some(format) = format else {
        return Ok(None);
    };
    if orientation == Orientation::NoTransforms {
        return Ok(None);
    }
    let mut image = DynamicImage::from_decoder(decoder)?;
    image.apply_orientation(orientation);

    let mut output = Cursor::new(Vec::new());
    if format == ImageFormat::Jpeg {
        // The default quality of 75 would visibly degrade maps.
        image.write_with_encoder(JpegEncoder::new_with_quality(&mut output, 92))?;
    } else {
        image.write_to(&mut output, format)?;
    }
    Ok(Some(output.into_inner()))
}

/// Turn an image file upright in place.
pub fn upright_file(path: &Path) -> ImageResult<()> {
    if let Some(bytes) = upright(&std::fs::read(path)?)? {
        std::fs::write(path, bytes)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A landscape JPEG, optionally tagged with an EXIF orientation.
    fn jpeg(orientation: Option<u8>) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(4, 2)
            .write_to(&mut bytes, ImageFormat::Jpeg)
            .unwrap();
        let mut bytes = bytes.into_inner();
        if let Some(orientation) = orientation {
            let mut exif = b"\xff\xe1\x00\x22Exif\0\0II*\0\x08\0\0\0\x01\0".to_vec();
            exif.extend([0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0]);
            exif.extend([0, 0, 0, 0]);
            bytes.splice(2..2, exif);
        }
        bytes
    }

    #[test]
    fn turns_a_rotated_photo_upright_once() {
        let turned = upright(&jpeg(Some(6))).unwrap().expect("must be turned");
        let image = image::load_from_memory(&turned).unwrap();
        assert_eq!((image.width(), image.height()), (2, 4));
        assert!(upright(&turned).unwrap().is_none());
    }

    #[test]
    fn leaves_other_images_untouched() {
        assert!(upright(&jpeg(None)).unwrap().is_none());
        assert!(upright(&jpeg(Some(1))).unwrap().is_none());
    }
}
