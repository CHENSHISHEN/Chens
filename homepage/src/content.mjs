export const summary = body => body.replace(/```[\s\S]*?```/g,'').replace(/!?(?:\[\[)[\s\S]*?\]\]/g,'').replace(/[#>*_`\[\]]/g,'').trim().slice(0,140);

// Dimensions are read from bytes already fetched by the authenticated media path.
export function imageSize(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(bytes.subarray(0,6).toString())) return {width:bytes.readUInt16LE(6),height:bytes.readUInt16LE(8)};
  if (bytes.length >= 30 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP' && bytes.toString('ascii',12,16)==='VP8X') return {width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
  if (bytes.length >= 4 && bytes[0]===255 && bytes[1]===216) {
    let offset=2;
    while(offset+4<=bytes.length){
      if(bytes[offset++]!==255)break;
      while(offset<bytes.length && bytes[offset]===255)offset++;
      const marker=bytes[offset++];if(marker===218||marker===217)break;
      if(marker===1||(marker>=208&&marker<=215))continue;
      if(offset+2>bytes.length)break;
      const size=bytes.readUInt16BE(offset);if(size<2||offset+size>bytes.length)break;
      if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&size>=7)return {height:bytes.readUInt16BE(offset+3),width:bytes.readUInt16BE(offset+5)};
      offset+=size;
    }
  }
  return {};
}
