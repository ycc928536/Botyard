const utf8=new TextEncoder();
export function csvBytes(rows:string[][]){
  return utf8.encode("\ufeff"+rows.map(row=>row.map(value=>{
    const safe=/^\s*[=+@\-＝＋＠－]|^[\r\n\t]/u.test(value)?"'"+value:value;
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(",")).join("\r\n"));
}

// Store the small Open XML parts without compression.
function zip(parts:Record<string,string>){
  const data:number[]=[],directory:number[]=[];
  const u16=(n:number)=>[n&255,n>>>8&255];
  const u32=(n:number)=>[...u16(n),...u16(n>>>16)];
  for(const [path,text] of Object.entries(parts)){
    const name=utf8.encode(path), bytes=utf8.encode(text);
    let crc=-1;
    for(const b of bytes){
      crc^=b;
      for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    const common=[20,0,0,0,0,0,0,0,33,0,...u32(~crc),...u32(bytes.length),...u32(bytes.length),...u16(name.length),0,0];
    directory.push(...u32(0x02014b50),20,0,...common,...Array(10).fill(0),...u32(data.length),...name);
    data.push(...u32(0x04034b50),...common,...name);
    for(const b of bytes)data.push(b);
  }
  const size=data.length,count=Object.keys(parts).length;
  data.push(...directory,...u32(0x06054b50),0,0,0,0,...u16(count),...u16(count),...u32(directory.length),...u32(size),0,0);
  return new Uint8Array(data);
}
export function workbook(rows:string[][]){
  const ns="http://schemas.openxmlformats.org/";
  const rel=ns+"officeDocument/2006/relationships";
  const main=ns+"spreadsheetml/2006/main";
  const links=(type:string,target:string)=>'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+type+'" Target="'+target+'"/></Relationships>';
  const content=rows.map(row=>"<row>"+row.map(v=>{
    if(v.length>32767)throw Error("单元格超过 Excel 字数限制，请导出 CSV");
    const text=v.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    return '<c t="inlineStr"><is><t xml:space="preserve">'+text+'</t></is></c>';
  }).join("")+"</row>").join("");
  return zip({
    "[Content_Types].xml":'<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":links("officeDocument","xl/workbook.xml"),
    "xl/workbook.xml":'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":links("worksheet","worksheets/sheet1.xml"),
    "xl/worksheets/sheet1.xml":'<worksheet xmlns="'+main+'"><sheetData>'+content+'</sheetData></worksheet>'
  });
}
