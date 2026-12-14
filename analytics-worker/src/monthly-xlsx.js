import {xlsxTemplate,cellStyles} from './monthly-xlsx-template.js';
const utf8=new TextEncoder();
const xml=value=>String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function cell(ref,value,style,formula='') {
  if(formula)return `<x:c r="${ref}" s="${style}"><x:f>${xml(formula)}</x:f><x:v>${value}</x:v></x:c>`;
  if(typeof value==='number')return `<x:c r="${ref}" s="${style}"><x:v>${value}</x:v></x:c>`;
  // All source text is an inline string, never a spreadsheet formula or hyperlink.
  return `<x:c r="${ref}" s="${style}" t="inlineStr"><x:is><x:t xml:space="preserve">${xml(value)}</x:t></x:is></x:c>`;
}
function row(n,values,styleRow=n,height=24){return `<x:row r="${n}" ht="${height}" customHeight="1">${values.map((v,i)=>cell(String.fromCharCode(65+i)+n,v,cellStyles[String.fromCharCode(65+i)+styleRow]||2)).join('')}</x:row>`;}
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function block(size,fields){const bytes=new Uint8Array(size),v=new DataView(bytes.buffer);for(const [offset,value,width] of fields)width===2?v.setUint16(offset,value,true):v.setUint32(offset,value,true);return bytes;}
function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;}
// Small standards-based STORE ZIP encoder: no runtime dependencies or compression CPU.
export function zipXlsx(entries){
  const locals=[],directory=[];let offset=0;
  for(const [path,text] of Object.entries(entries)){
    const name=utf8.encode(path),data=utf8.encode(text),crc=crc32(data);
    const local=block(30,[[0,0x04034b50,4],[4,20,2],[6,0x800,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,name.length,2]]);
    const central=block(46,[[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x800,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,name.length,2],[42,offset,4]]);
    locals.push(local,name,data);directory.push(central,name);offset+=local.length+name.length+data.length;
  }
  const c=concat(directory),count=Object.keys(entries).length;
  return concat([...locals,c,block(22,[[0,0x06054b50,4],[8,count,2],[10,count,2],[12,c.length,4],[16,offset,4]])]);
}
export function monthlyXlsx(report){
  if(report.rows.length>100000)throw Error('monthly_income_too_many_rows');
  const [year,month]=report.range.month.split('-'),s=report.summary;
  const content=[row(2,['CATALINA JAPAN 收入明细']),row(3,[`${year}年${Number(month)}月（日本时间）`]),
    row(5,[`${s.partial?'已接入来源合计':'合计'}：${s.total.count} 笔，${s.total.amount.toLocaleString('en-US')} 日元；${s.sites.filter(s=>!s.ok).map(s=>s.site+' '+s.reason).join('；')}`]),
    row(6,[`退款 ${s.refunds} 笔，单独统计、不计收入。非日元付款 ${s.excludedCurrency} 笔，未并入日元明细。`]),
    row(7,['没查成：Amazon KDP、知识星球、银行转账/微信支付宝线下；Stripe连接器未连接（站内Stripe已含）。']),
    row(8,['来源：BJT / KISO、Progress、Plus付款记录；缺失字段写“未记录”。IP国家与自申告分别保留，不互相覆盖。']),
    row(10,['付款日期（JST）','购买内容','金额（日元）','付款平台','业务','站点','客人邮箱','系统所在地 / IP','说明','币种','判定依据','IP国家','自申告','海外地区','order_id'],10,28)];
  report.rows.forEach((r,i)=>content.push(row(i+11,[(Date.parse(r.paid_at)+9*3600000)/86400000+25569,r.product,r.amount,r.platform,r.business,r.site,r.email,r.location,r.note,r.currency,r.locationBasis,r.ipCountry,r.buyerLocation,r.overseasRegion,r.orderId],11,48)));
  const last=11+report.rows.length;
  let line=last+1;
  for(const [title,groups,column] of [['按业务合计',report.groups.businesses,'E'],['按付款平台合计',report.groups.platforms,'D']]){
    content.push(row(line++,[title],12,26));
    for(const group of groups){
      const formula=`SUMIFS($C$11:$C$${last-1},$${column}$11:$${column}$${last-1},A${line})`;
      content.push(`<x:row r="${line}" ht="26" customHeight="1">${cell('A'+line,group.name,cellStyles.B11)}${cell('C'+line,group.amount,cellStyles.C11,formula)}</x:row>`);
      line++;
    }
    line++;
  }
  const formula=report.rows.length?`SUM(C11:C${last-1})`:'0';
  content.push(`<x:row r="${line}" ht="26" customHeight="1">${cell('A'+line,s.partial?'总计（已接入来源）':'总计',cellStyles.A12)}${cell('C'+line,s.total.amount,cellStyles.C12,formula)}</x:row>`);
  const entries={...xlsxTemplate};
  entries['xl/worksheets/sheet1.xml']=entries['xl/worksheets/sheet1.xml'].replace(/<x:sheetData>[\s\S]*?<\/x:sheetData>/,`<x:sheetData>${content.join('')}</x:sheetData>${report.rows.length?`<x:autoFilter ref="A10:O${last-1}"/>`:''}`);
  const bytes=zipXlsx(entries);
  if(bytes.length>20*1024*1024)throw Error('monthly_income_attachment_too_large');
  return bytes;
}
