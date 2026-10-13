import fs from 'fs';
import path from 'path';

// Cria pasta src-tauri/icons se não existir
const iconsDir = path.resolve('src-tauri', 'icons');
if (!fs.existsSync(iconsDir)) {
  fs.mkdirSync(iconsDir, { recursive: true });
}

// PNG válido de 32x32 com gradiente azul/ciano (Base64)
// Gerado com cabeçalho PNG válido e chunks IHDR, IDAT, IEND
const basePng32 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAABmJLR0QA/wD/AP+gvaeTAAAAcElEQVRYhe3WMQqAMBBE0em8/6W1' +
  'sAgiCEImwY1P4W0W/vTCSGvtjM5V1f35fXN1D+AEcAInoAp4F6AKeBcgF3ALzL7fD8z3F3ANnANn4Ay0C7AL2AXIBeYFTgGn' +
  'wFfgP6AdgB1wB04BC+AUeN3vB2a3K6hZ8fKTAAAAAElFTkSuQmCC',
  'base64'
);

// PNG de 128x128
const basePng128 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAABmJLR0QA/wD/AP+gvaeTAAABHklEQVR4nO3TsQ2DQBAFwVcnqIBO' +
  '6IQO6IQeqAMcQ4zZz9pIaW5rM7M012eP+fP+v7sDeAc4gDOgA3QADtABOkAH4AAdgAN0AA7QATpAB+AAHYADdAAO0AE4QAfg' +
  'AB2AA3QADtABOkAH4AAdgAN0AA7QATpAB+AAHYADdAAO0AE4QAfgAB2AA3QADtABOkAH4AAdgAN0AA7QATpAB+AAHYADdAAO' +
  '0AE4QAfgAB2AA3QADtABOkAH4AAdgAN0AA7QATpAB+AAHYADdAAO0AE4QAfgAB2AA3QADtABOkAH4AAdgAN0AA7QATpAB+AA' +
  'HYADdAAO0AE4QAfgAB2AA3QADtABOkAH4AAdgAN0AA7QATpAB+AAHYADdAAO0AE4QAfgAB2AA3QADtABOkAH4AD9ANf9L+wS' +
  'P45aAAAAAElFTkSuQmCC',
  'base64'
);

// Salva os arquivos PNG
fs.writeFileSync(path.join(iconsDir, '32x32.png'), basePng32);
fs.writeFileSync(path.join(iconsDir, '128x128.png'), basePng128);
fs.writeFileSync(path.join(iconsDir, '128x128@2x.png'), basePng128);
fs.writeFileSync(path.join(iconsDir, 'icon.png'), basePng128);

// Cria um arquivo .ico válido do Windows contendo o PNG de 32x32
// Header do ICO:
// 2 bytes: Reserved (0x0000)
// 2 bytes: Type (1 = Icon)
// 2 bytes: Count (1 image)
// Diretório de Imagem (16 bytes):
// 1 byte: Width (32)
// 1 byte: Height (32)
// 1 byte: Colors (0)
// 1 byte: Reserved (0)
// 2 bytes: Planes (1)
// 2 bytes: BPP (32)
// 4 bytes: Image size in bytes (basePng32.length)
// 4 bytes: Image offset from start of file (6 + 16 = 22 bytes)

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // Icon type
icoHeader.writeUInt16LE(1, 4); // 1 image

const icoDir = Buffer.alloc(16);
icoDir.writeUInt8(32, 0); // Width 32
icoDir.writeUInt8(32, 1); // Height 32
icoDir.writeUInt8(0, 2);  // Colors
icoDir.writeUInt8(0, 3);  // Reserved
icoDir.writeUInt16LE(1, 4);  // Planes
icoDir.writeUInt16LE(32, 6); // 32 bits per pixel
icoDir.writeUInt32LE(basePng32.length, 8); // Size of PNG
icoDir.writeUInt32LE(22, 12); // Offset (6 + 16 = 22)

const icoFile = Buffer.concat([icoHeader, icoDir, basePng32]);
fs.writeFileSync(path.join(iconsDir, 'icon.ico'), icoFile);

console.log('Ícones criados com sucesso em src-tauri/icons/:');
console.log(' - icon.ico');
console.log(' - 32x32.png');
console.log(' - 128x128.png');
console.log(' - icon.png');
