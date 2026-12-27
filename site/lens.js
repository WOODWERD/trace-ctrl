// Copyright (C) 2026 WOODWERD LLC. SPDX-License-Identifier: AGPL-3.0-only
// Reads which lens a photo was taken with, from the details a camera writes into a JPEG (EXIF).

const JPEG_START = 0xffd8;
const APP1_SEGMENT = 0xe1; // where EXIF is kept
const IMAGE_DATA = 0xda; // no more details after this
const EXIF_WORD = 0x45786966; // "Exif"
const INTEL_ORDER = 0x4949; // smallest byte first
const EXIF_DIRECTORY_TAG = 0x8769;
const FOCAL_LENGTH_35MM_TAG = 0xa405;
const DIGITAL_ZOOM_TAG = 0xa404;
const NO_ZOOM = 1.05; // up to this, it isn't zoomed

/** Where a tag's value sits in one of EXIF's directories, or 0 if it isn't there. */
function findTag(view, directory, tag, isLittleEndian) {
  const count = view.getUint16(directory, isLittleEndian);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + 12 * i;
    if (view.getUint16(entry, isLittleEndian) === tag) return entry + 8;
  }
  return 0;
}

/** Some phones count digital zoom in the focal length and some don't, so after zooming it can't be relied on. */
function isZoomed(view, ratio, isLittleEndian) {
  return view.getUint32(ratio, isLittleEndian) > NO_ZOOM * view.getUint32(ratio + 4, isLittleEndian);
}

function readFocalLength(view) {
  if (view.getUint16(0) !== JPEG_START) return null;
  let segment = 2;
  while (view.getUint8(segment) === 0xff && view.getUint8(segment + 1) !== IMAGE_DATA) {
    if (view.getUint8(segment + 1) === APP1_SEGMENT && view.getUint32(segment + 4) === EXIF_WORD) {
      const start = segment + 10; // offsets inside EXIF count from here
      const isLittleEndian = view.getUint16(start) === INTEL_ORDER;
      const follow = (offset) => start + view.getUint32(offset, isLittleEndian);
      const pointer = findTag(view, follow(start + 4), EXIF_DIRECTORY_TAG, isLittleEndian);
      const value = pointer && findTag(view, follow(pointer), FOCAL_LENGTH_35MM_TAG, isLittleEndian);
      const zoom = pointer && findTag(view, follow(pointer), DIGITAL_ZOOM_TAG, isLittleEndian);
      if (zoom && isZoomed(view, follow(zoom), isLittleEndian)) return null;
      return (value && view.getUint16(value, isLittleEndian)) || null;
    }
    segment += 2 + view.getUint16(segment + 2);
  }
  return null;
}

/**
 * The lens's focal length in mm, as it would be on a 35 mm film camera, or null if the photo doesn't say or was
 * zoomed digitally.
 * Give it the original file, because a redrawn photo has lost these details.
 */
export async function focalLength35(file) {
  const DETAILS_WITHIN = 262144; // bytes from the start of the file
  const view = new DataView(await file.slice(0, DETAILS_WITHIN).arrayBuffer());
  try {
    return readFocalLength(view);
  } catch {
    return null; // cut short or damaged
  }
}
