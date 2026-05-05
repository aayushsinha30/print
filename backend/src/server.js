const express = require("express");
const cors = require("cors");
const fs = require("fs-extra");
const path = require("path");
const QRCode = require("qrcode");
const { v4: uuidv4 } = require("uuid");
const { Client, LocalAuth, MessageMedia } = require("whatsapp-web.js");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 8099;
const ROOT = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const MEDIA_DIR = path.join(DATA_DIR, "media");
const QR_DIR = path.join(DATA_DIR, "qr");
const WA_QR_FILE = path.join(DATA_DIR, "wa-qr.png");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
fs.ensureDirSync(MEDIA_DIR); fs.ensureDirSync(QR_DIR);

const defaultSettings = {
  shopName:"My Print Shop",
  whatsappDisplayName:"Printyan Assistant",
  ownerWhatsAppNumber:"",
  publicBaseUrl:"http://localhost:8099",
  paymentMode:"upi-qr",
  upiId:"",
  payeeName:"My Print Shop",
  upiNotePrefix:"Print bill",
  phonepeMerchantId:"",
  phonepeSaltKey:"",
  phonepeSaltIndex:"",
  phonepeCallbackUsername:"",
  phonepeCallbackPassword:"",
  autoPrintEnabled:true,
  printerName:"",
  estimatedMinutesPerPage:2,
  greetMenuText:"Welcome to {{shopName}}.\n\nPlease choose an option:",
  receivedFileText:"We received your file. Please reply with quantity.\n\nExample: 5",
  billText:"Order created successfully.\nProduct: {{product}}\nQuantity: {{qty}}\nTotal: {{total}}\n\nPlease pay using the QR code below.",
  paidText:"Payment received successfully for order {{orderId}}.\nEstimated waiting time: {{eta}}.",
  printingText:"Printing has started for order {{orderId}}.",
  readyText:"Your order {{orderId}} is ready for pickup.",
  products:{
    bwA4:{name:"B/W A4",price:3,enabled:true},
    colorA4:{name:"Color A4",price:10,enabled:true},
    bwA3:{name:"B/W A3",price:10,enabled:true},
    colorA3:{name:"Color A3",price:25,enabled:true},
    laminate:{name:"Lamination",price:30,enabled:true},
    spiral:{name:"Spiral binding",price:40,enabled:true}
  }
};

if (!fs.existsSync(ORDERS_FILE)) fs.writeJsonSync(ORDERS_FILE, []);
if (!fs.existsSync(SESSIONS_FILE)) fs.writeJsonSync(SESSIONS_FILE, {});
if (!fs.existsSync(SETTINGS_FILE)) fs.writeJsonSync(SETTINGS_FILE, defaultSettings, { spaces: 2 });

app.use(cors());
app.use(express.json({limit:"25mb"}));
app.use('/static', express.static(DATA_DIR));

let waState = { ready:false, qrImageUrl:null, lastEvent:"starting" };
const read = (f, fb)=>{ try { return fs.readJsonSync(f); } catch { return fb; } };
const write = (f, v)=> fs.writeJsonSync(f, v, { spaces: 2 });
const settings = ()=> ({ ...defaultSettings, ...read(SETTINGS_FILE, defaultSettings) });
const saveSettings = s => write(SETTINGS_FILE, s);
const orders = ()=> read(ORDERS_FILE, []);
const saveOrders = o => write(ORDERS_FILE, o);
const sessions = ()=> read(SESSIONS_FILE, {});
const saveSessions = s => write(SESSIONS_FILE, s);
const brand = ()=> `${settings().shopName} · Printyan`;
const money = n => `Rs ${Number(n||0).toFixed(0)}`;
const eta = qty => { const per = Number(settings().estimatedMinutesPerPage||2), q = Number(qty||1); return `${Math.max(5,q*per)}-${Math.max(10,q*(per+1))} mins`; };
const text = (tpl, vars)=> String(tpl||"").replace(/\{\{(.*?)\}\}/g, (_,k)=> vars[k.trim()] ?? "");
const getProductKey = n => (["bwA4","colorA4","bwA3","colorA3","laminate","spiral"][Number(n)-1] || "bwA4");
const productName = k => settings().products?.[k]?.name || k;
const productPrice = k => Number(settings().products?.[k]?.price || 0);
const menuLines = ()=> {
  const order=["bwA4","colorA4","bwA3","colorA3","laminate","spiral"];
  return order.map((k,i)=> settings().products?.[k]?.enabled===false ? null : `${i+1} - ${productName(k)}`).filter(Boolean).join("\n");
};
const ensureSession = chatId => {
  const all = sessions();
  if(!all[chatId]) all[chatId] = { step:"idle", productType:"bwA4", qty:1, files:[], currentOrderId:null, customerName:"Customer", phone:chatId.replace("@c.us","") };
  saveSessions(all);
  return all[chatId];
};
const saveSession = (chatId, s)=> { const all=sessions(); all[chatId]=s; saveSessions(all); };

async function saveIncomingMedia(msg, chatId){
  const media = await msg.downloadMedia();
  if(!media) return null;
  const ext = (media.filename?.split('.').pop()) || (media.mimetype?.split('/')[1]) || 'bin';
  const dir = path.join(MEDIA_DIR, chatId.replace(/[^0-9]/g,''));
  await fs.ensureDir(dir);
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const filePath = path.join(dir, fileName);
  await fs.writeFile(filePath, media.data, 'base64');
  return { fileName, filePath, mimetype: media.mimetype };
}

async function createQr(order){
  const s=settings();
  let payload = `${s.publicBaseUrl}/pay/${order.id}`;
  if(s.upiId && s.payeeName){
    const amt=Number(order.total).toFixed(2);
    payload=`upi://pay?pa=${encodeURIComponent(s.upiId)}&pn=${encodeURIComponent(s.payeeName)}&am=${amt}&cu=INR&tn=${encodeURIComponent((s.upiNotePrefix||'Print bill')+' '+order.id)}`;
  }
  order.qrFile=`${order.id}.png`;
  order.qrUrl=`/static/qr/${order.qrFile}`;
  await QRCode.toFile(path.join(QR_DIR, order.qrFile), payload, { width:512, margin:1 });
  return order;
}

const wa = new Client({
  authStrategy:new LocalAuth({ dataPath:path.join(DATA_DIR, 'wweb-session') }),
  puppeteer:{ headless:true, args:['--no-sandbox','--disable-setuid-sandbox'] }
});

wa.on('qr', async qr=>{
  await QRCode.toFile(WA_QR_FILE, qr, { width:360, margin:1 });
  waState={ ready:false, qrImageUrl:`/static/wa-qr.png?t=${Date.now()}`, lastEvent:'qr' };
});
wa.on('ready', ()=> waState={ ready:true, qrImageUrl:null, lastEvent:'ready' });
wa.on('authenticated', ()=> waState.lastEvent='authenticated');
wa.on('disconnected', ()=> waState={ ready:false, qrImageUrl:null, lastEvent:'disconnected' });

wa.on('message', async msg=>{
  if(msg.fromMe) return;
  const chatId=msg.from;
  const low=(msg.body||'').trim().toLowerCase();
  const s=settings();
  const session=ensureSession(chatId);
  session.customerName=msg._data?.notifyName || session.customerName;

  if(msg.hasMedia){
    const file=await saveIncomingMedia(msg,chatId);
    if(file){
      session.files.push(file);
      session.step='awaiting_quantity';
      saveSession(chatId,session);
      await wa.sendMessage(chatId, `${brand()}\n\n${text(s.receivedFileText,{shopName:s.shopName})}`);
      return;
    }
  }

  if(['hi','hello','start','menu'].includes(low)){
    session.step='awaiting_option';
    session.files=[];
    session.qty=1;
    saveSession(chatId,session);
    await wa.sendMessage(chatId, `${brand()}\n\n${text(s.greetMenuText,{shopName:s.shopName})}\n\n${menuLines()}\n\nReply with the option number and then send your file.`);
    return;
  }

  if(low==='new'){
    session.step='awaiting_option';
    session.files=[];
    session.qty=1;
    saveSession(chatId,session);
    await wa.sendMessage(chatId, `${brand()}\n\nNew order started.\n\n${menuLines()}\n\nReply with the option number.`);
    return;
  }

  if(/^\d+$/.test(low) && Number(low)>=1 && Number(low)<=6 && session.step!=='awaiting_quantity'){
    const k=getProductKey(low);
    if(s.products?.[k]?.enabled===false){
      await wa.sendMessage(chatId, `${brand()}\n\nThis option is currently disabled.`);
      return;
    }
    session.productType=k;
    session.step='awaiting_file';
    saveSession(chatId,session);
    await wa.sendMessage(chatId, `${brand()}\n\nSelected: ${productName(k)}\nPrice: ${money(productPrice(k))} per unit\n\nNow send your file.`);
    return;
  }

  if(low==='status'){
    const order=orders().find(o=>o.phone===session.phone);
    if(!order){
      await wa.sendMessage(chatId, `${brand()}\n\nNo order found for this number yet.`);
      return;
    }
    await wa.sendMessage(chatId, `${brand()}\n\nOrder ID: ${order.id}\nProduct: ${productName(order.productType)}\nQuantity: ${order.qty}\nTotal: ${money(order.total)}\nPayment: ${order.paymentStatus}\nPrint: ${order.printStatus}`);
    return;
  }

  if(session.step==='awaiting_quantity' && /^\d+$/.test(low)){
    session.qty=Math.max(1,Number(low));
    let order={
      id:uuidv4(),
      customerName:session.customerName,
      phone:session.phone,
      files:session.files,
      productType:session.productType,
      qty:session.qty,
      total:productPrice(session.productType)*session.qty,
      paymentStatus:'pending',
      printStatus:'waiting-payment',
      createdAt:new Date().toISOString(),
      paymentMode:s.paymentMode
    };
    order=await createQr(order);
    const all=orders();
    all.unshift(order);
    saveOrders(all);
    session.currentOrderId=order.id;
    session.step='awaiting_payment';
    saveSession(chatId,session);
    await wa.sendMessage(chatId, `${brand()}\n\n${text(s.billText,{product:productName(order.productType),qty:order.qty,total:money(order.total),orderId:order.id,shopName:s.shopName})}`);
    await wa.sendMessage(chatId, MessageMedia.fromFilePath(path.join(QR_DIR, order.qrFile)), { caption:`${s.shopName} payment QR · Order ${order.id}` });
    return;
  }

  if(session.step==='awaiting_file'){
    await wa.sendMessage(chatId, `${brand()}\n\nPlease send your file now as image, PDF, or document.`);
    return;
  }

  await wa.sendMessage(chatId, `${brand()}\n\nSend menu to start or status to check an order.`);
});

wa.initialize().catch(console.error);

app.get('/health', (_,res)=> res.json({ ok:true, waState, settings:settings() }));
app.get('/orders', (_,res)=> res.json(orders()));
app.post('/settings', (req,res)=>{
  const cur=settings();
  const merged={...cur,...req.body, products:{...cur.products,...(req.body.products||{})}};
  saveSettings(merged);
  res.json({ok:true,settings:merged});
});
app.post('/orders/:id/mark-paid', async (req,res)=>{
  const all=orders();
  const o=all.find(x=>x.id===req.params.id);
  if(!o) return res.status(404).json({ok:false});
  o.paymentStatus='paid';
  o.printStatus='printing';
  saveOrders(all);
  try {
    const s=settings();
    await wa.sendMessage(`${o.phone}@c.us`, `${brand()}\n\n${text(s.paidText,{orderId:o.id,eta:eta(o.qty),shopName:s.shopName})}`);
    await wa.sendMessage(`${o.phone}@c.us`, `${brand()}\n\n${text(s.printingText,{orderId:o.id,eta:eta(o.qty),shopName:s.shopName})}`);
  } catch {}
  res.json({ok:true});
});
app.post('/orders/:id/mark-ready', async (req,res)=>{
  const all=orders();
  const o=all.find(x=>x.id===req.params.id);
  if(!o) return res.status(404).json({ok:false});
  o.printStatus='ready';
  saveOrders(all);
  try {
    const s=settings();
    await wa.sendMessage(`${o.phone}@c.us`, `${brand()}\n\n${text(s.readyText,{orderId:o.id,shopName:s.shopName})}`);
  } catch {}
  res.json({ok:true});
});

app.listen(PORT, ()=> console.log(`Printyan backend on ${PORT}`));
