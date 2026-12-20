#!/usr/bin/env node
/**
 * Deterministically renders the Along Meeting macOS App Icon (Concept A — Obsidian Waveform)
 * at 1024x1024 using native macOS CoreGraphics (Swift) and compiles it into AppIcon.icns.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_ICNS = path.join(REPO_ROOT, 'apps', 'macos-app', 'Resources', 'AppIcon.icns');
const OUT_PREVIEW_PNG = path.join(REPO_ROOT, 'assets', 'app-icon-1024.png');

const SWIFT_RENDERER = `
import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: render-icon <outPngPath>\\n", stderr)
    exit(1)
}
let outPath = CommandLine.arguments[1]
let size = 1024
let cs = CGColorSpace(name: CGColorSpace.sRGB)!

guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: size * 4,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    fputs("Failed to create CGContext\\n", stderr)
    exit(2)
}

ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)
ctx.interpolationQuality = .high

// Flip to top-left origin to match SVG coordinates 1:1
ctx.translateBy(x: 0, y: CGFloat(size))
ctx.scaleBy(x: 1, y: -1)

func color(_ hex: UInt32, _ alpha: CGFloat = 1.0) -> CGColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255.0
    let g = CGFloat((hex >> 8) & 0xFF) / 255.0
    let b = CGFloat(hex & 0xFF) / 255.0
    return CGColor(colorSpace: cs, components: [r, g, b, alpha])!
}

// 1. Subtle Apple HIG Dock drop shadow + Outer Obsidian Squircle (824x824 centered)
let outerRect = CGRect(x: 100, y: 100, width: 824, height: 824)
let outerPath = CGPath(roundedRect: outerRect, cornerWidth: 185, cornerHeight: 185, transform: nil)

ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -22), blur: 36, color: color(0x000000, 0.45))
ctx.addPath(outerPath)
ctx.setFillColor(color(0x141417))
ctx.fillPath()
ctx.restoreGState()

// Fill outer machined obsidian shell gradient
ctx.saveGState()
ctx.addPath(outerPath)
ctx.clip()
let shellGrad = CGGradient(
    colorsSpace: cs,
    colors: [color(0x232329), color(0x111113)] as CFArray,
    locations: [0.0, 1.0]
)!
ctx.drawLinearGradient(shellGrad, start: CGPoint(x: 512, y: 100), end: CGPoint(x: 512, y: 924), options: [])
ctx.restoreGState()

// Outer crisp specular rim
let rimRect = CGRect(x: 102, y: 102, width: 820, height: 820)
let rimPath = CGPath(roundedRect: rimRect, cornerWidth: 183, cornerHeight: 183, transform: nil)
ctx.saveGState()
ctx.addPath(rimPath)
ctx.setStrokeColor(color(0xFFFFFF, 0.14))
ctx.setLineWidth(4)
ctx.strokePath()
ctx.restoreGState()

// 2. Machined recessed acoustic faceplate
let plateRect = CGRect(x: 148, y: 148, width: 728, height: 728)
let platePath = CGPath(roundedRect: plateRect, cornerWidth: 142, cornerHeight: 142, transform: nil)
ctx.saveGState()
ctx.addPath(platePath)
ctx.clip()
let plateGrad = CGGradient(
    colorsSpace: cs,
    colors: [color(0x18181C), color(0x0E0E10)] as CFArray,
    locations: [0.0, 1.0]
)!
ctx.drawLinearGradient(plateGrad, start: CGPoint(x: 512, y: 148), end: CGPoint(x: 512, y: 876), options: [])
ctx.restoreGState()

ctx.saveGState()
ctx.addPath(platePath)
ctx.setStrokeColor(color(0xFFFFFF, 0.07))
ctx.setLineWidth(3)
ctx.strokePath()
ctx.restoreGState()

// 3. 5 Precision Monochrome Ivory Waveform Bars
let bars: [(CGFloat, CGFloat, CGFloat)] = [
    (268, 428, 168),
    (375, 346, 332),
    (482, 256, 512),
    (589, 346, 332),
    (696, 428, 168),
]
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -4), blur: 10, color: color(0x000000, 0.35))
ctx.setFillColor(color(0xF4F4F5))
for (x, y, h) in bars {
    let rect = CGRect(x: x, y: y, width: 60, height: h)
    let p = CGPath(roundedRect: rect, cornerWidth: 30, cornerHeight: 30, transform: nil)
    ctx.addPath(p)
    ctx.fillPath()
}
ctx.restoreGState()

// 4. Studio Crimson Live REC Indicator Dot
let recRect = CGRect(x: 754 - 46, y: 268 - 46, width: 92, height: 92)
ctx.saveGState()
ctx.setShadow(offset: CGSize(width: 0, height: -3), blur: 10, color: color(0x000000, 0.40))
ctx.setFillColor(color(0xE5484D))
ctx.fillEllipse(in: recRect)
ctx.restoreGState()

guard let cgImage = ctx.makeImage() else {
    fputs("Failed to create CGImage\\n", stderr)
    exit(3)
}
let rep = NSBitmapImageRep(cgImage: cgImage)
guard let pngData = rep.representation(using: .png, properties: [:]) else {
    fputs("Failed to encode PNG\\n", stderr)
    exit(4)
}
try pngData.write(to: URL(fileURLWithPath: outPath))
`;

function main() {
  if (process.platform !== 'darwin') {
    throw new Error('generate-macos-icon.mjs must be run on macOS.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'along-icon-gen-'));
  const modCache = path.join(tmpDir, 'modcache');
  fs.mkdirSync(modCache, { recursive: true });

  try {
    const swiftFile = path.join(tmpDir, 'render-icon.swift');
    const binFile = path.join(tmpDir, 'render-icon');
    fs.writeFileSync(swiftFile, SWIFT_RENDERER, 'utf-8');

    const compile = spawnSync(
      'swiftc',
      ['-O', '-module-cache-path', modCache, '-framework', 'AppKit', '-framework', 'CoreGraphics', swiftFile, '-o', binFile],
      { stdio: 'inherit' }
    );
    if (compile.status !== 0) {
      throw new Error(`swiftc failed (${compile.status})`);
    }

    fs.mkdirSync(path.dirname(OUT_PREVIEW_PNG), { recursive: true });
    const render = spawnSync(binFile, [OUT_PREVIEW_PNG], { stdio: 'inherit' });
    if (render.status !== 0 || !fs.existsSync(OUT_PREVIEW_PNG)) {
      throw new Error('Failed to render 1024x1024 icon PNG');
    }

    // Pack standard macOS .icns container directly (100% deterministic, zero iconutil sandbox quirks)
    const icnsEntries = [
      ['icp4', 16],
      ['icp5', 32],
      ['icp6', 64],
      ['ic07', 128],
      ['ic08', 256],
      ['ic09', 512],
      ['ic10', 1024],
      ['ic11', 32],
      ['ic12', 64],
      ['ic13', 256],
      ['ic14', 512],
    ];

    const resizedCache = new Map();
    const getPngForSize = (px) => {
      if (resizedCache.has(px)) return resizedCache.get(px);
      if (px === 1024) {
        const buf = fs.readFileSync(OUT_PREVIEW_PNG);
        resizedCache.set(px, buf);
        return buf;
      }
      const dst = path.join(tmpDir, `icon_${px}.png`);
      const s = spawnSync('sips', ['-z', String(px), String(px), OUT_PREVIEW_PNG, '--out', dst], {
        stdio: 'ignore',
      });
      if (s.status !== 0 || !fs.existsSync(dst)) throw new Error(`sips failed for ${px}px`);
      const buf = fs.readFileSync(dst);
      resizedCache.set(px, buf);
      return buf;
    };

    const chunks = [];
    for (const [osType, px] of icnsEntries) {
      const pngBuf = getPngForSize(px);
      const header = Buffer.alloc(8);
      header.write(osType, 0, 4, 'ascii');
      header.writeUInt32BE(8 + pngBuf.length, 4);
      chunks.push(header, pngBuf);
    }

    const totalSize = 8 + chunks.reduce((sum, b) => sum + b.length, 0);
    const fileHeader = Buffer.alloc(8);
    fileHeader.write('icns', 0, 4, 'ascii');
    fileHeader.writeUInt32BE(totalSize, 4);

    fs.mkdirSync(path.dirname(OUT_ICNS), { recursive: true });
    fs.writeFileSync(OUT_ICNS, Buffer.concat([fileHeader, ...chunks]));

    const icnsKb = (fs.statSync(OUT_ICNS).size / 1024).toFixed(1);
    console.log(`[icon] Generated ${OUT_PREVIEW_PNG} (1024x1024)`);
    console.log(`[icon] Generated ${OUT_ICNS} (${icnsKb} KB)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
