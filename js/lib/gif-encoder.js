/**
 * مشفر GIF89a خفيف ومستقل يعمل دون إنترنت
 * يدعم الأبعاد المخصصة، الشفافية الاختيارية، التكرار، وتأخير الإطارات.
 */
export class GifEncoder {
  constructor(width, height) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.bytes = [];
    this.delay = 10; // بوحدة 1/100 من الثانية
    this.repeat = 0; // 0 = تكرار لا نهائي
    this.started = false;
  }

  setDelay(ms) {
    this.delay = Math.max(2, Math.round(ms / 10));
  }

  setRepeat(repeat) {
    this.repeat = repeat;
  }

  writeByte(b) {
    this.bytes.push(b & 0xff);
  }

  writeShort(v) {
    this.bytes.push(v & 0xff, (v >> 8) & 0xff);
  }

  writeString(s) {
    for (let i = 0; i < s.length; i++) {
      this.bytes.push(s.charCodeAt(i) & 0xff);
    }
  }

  start() {
    this.bytes = [];
    this.writeString('GIF89a');
    this.writeShort(this.width);
    this.writeShort(this.height);
    // Logical Screen Descriptor: no global color table (we write local per frame)
    this.writeByte(0x70);
    this.writeByte(0);
    this.writeByte(0);
    // Netscape Looping Application Extension
    if (this.repeat >= 0) {
      this.writeByte(0x21);
      this.writeByte(0xff);
      this.writeByte(0x0b);
      this.writeString('NETSCAPE2.0');
      this.writeByte(0x03);
      this.writeByte(0x01);
      this.writeShort(this.repeat);
      this.writeByte(0x00);
    }
    this.started = true;
  }

  /**
   * إضافة إطار من كائن ImageData (RGBA)
   * يستخدم لوحة ألوان منتظمة 6-6-6 (216 لونًا) + 40 درجة رمادي/شفافية = 256 لونًا سريعة وعملية
   */
  addFrame(imageData) {
    if (!this.started) this.start();
    const { data, width, height } = imageData;
    const totalPixels = width * height;
    const palette = this._buildUniformPalette();
    const indexed = new Uint8Array(totalPixels);
    const transparentIndex = 255;

    for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
      const a = data[p + 3];
      if (a < 128) {
        indexed[i] = transparentIndex;
      } else {
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const ri = Math.round((r / 255) * 5);
        const gi = Math.round((g / 255) * 5);
        const bi = Math.round((b / 255) * 5);
        indexed[i] = ri * 36 + gi * 6 + bi;
      }
    }

    // Graphic Control Extension
    this.writeByte(0x21);
    this.writeByte(0xf9);
    this.writeByte(0x04);
    this.writeByte(0x09); // Disposal method 2 (restore to background) + transparent flag
    this.writeShort(this.delay);
    this.writeByte(transparentIndex);
    this.writeByte(0x00);

    // Image Descriptor
    this.writeByte(0x2c);
    this.writeShort(0);
    this.writeShort(0);
    this.writeShort(this.width);
    this.writeShort(this.height);
    this.writeByte(0x87); // Local color table flag + 256 colors (2^(7+1))

    // Local Color Table
    for (let i = 0; i < palette.length; i++) {
      this.writeByte(palette[i]);
    }

    // LZW compressed image data
    const lzw = this._lzwEncode(indexed, 8);
    this.writeByte(8); // min code size
    let offset = 0;
    while (offset < lzw.length) {
      const chunk = Math.min(255, lzw.length - offset);
      this.writeByte(chunk);
      for (let i = 0; i < chunk; i++) {
        this.writeByte(lzw[offset + i]);
      }
      offset += chunk;
    }
    this.writeByte(0x00);
  }

  finish() {
    this.writeByte(0x3b); // GIF Trailer
    return new Blob([new Uint8Array(this.bytes)], { type: 'image/gif' });
  }

  _buildUniformPalette() {
    const pal = new Uint8Array(256 * 3);
    let idx = 0;
    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 6; g++) {
        for (let b = 0; b < 6; b++) {
          pal[idx++] = Math.round((r / 5) * 255);
          pal[idx++] = Math.round((g / 5) * 255);
          pal[idx++] = Math.round((b / 5) * 255);
        }
      }
    }
    // 40 gray levels for smooth anti-aliasing/shading fallback
    for (let i = 0; i < 40; i++) {
      const v = Math.round((i / 39) * 255);
      pal[idx++] = v;
      pal[idx++] = v;
      pal[idx++] = v;
    }
    return pal;
  }

  _lzwEncode(pixels, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const endCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = endCode + 1;
    const maxCode = 4096;

    let dict = new Map();
    const out = [];
    let curAccum = 0;
    let curBits = 0;

    const emit = (code) => {
      curAccum |= code << curBits;
      curBits += codeSize;
      while (curBits >= 8) {
        out.push(curAccum & 0xff);
        curAccum >>= 8;
        curBits -= 8;
      }
    };

    const resetDict = () => {
      dict = new Map();
      nextCode = endCode + 1;
      codeSize = minCodeSize + 1;
    };

    emit(clearCode);
    resetDict();

    if (pixels.length === 0) {
      emit(endCode);
      if (curBits > 0) out.push(curAccum & 0xff);
      return out;
    }

    let prefix = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
      const k = pixels[i];
      const key = (prefix << 8) | k;
      if (dict.has(key)) {
        prefix = dict.get(key);
      } else {
        emit(prefix);
        if (nextCode < maxCode) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize++;
          }
        } else {
          emit(clearCode);
          resetDict();
        }
        prefix = k;
      }
    }
    emit(prefix);
    emit(endCode);
    if (curBits > 0) out.push(curAccum & 0xff);
    return out;
  }
}
