const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
const db = new Database(process.env.DB_FILE || "ritik-deals.sqlite");
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const SHOP_WHATSAPP = "918003660969";

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
  console.error("Set ADMIN_PASSWORD to a strong password of at least 12 characters.");
  process.exit(1);
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error("Set SESSION_SECRET to a random secret of at least 32 characters.");
  process.exit(1);
}

db.exec(`
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL,
 description TEXT DEFAULT '',
 price INTEGER NOT NULL CHECK(price >= 0),
 category TEXT DEFAULT 'अन्य',
 image TEXT DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 customer TEXT NOT NULL,
 phone TEXT NOT NULL,
 address TEXT NOT NULL,
 items TEXT NOT NULL,
 total INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`);

if (db.prepare("SELECT COUNT(*) AS n FROM products").get().n === 0) {
  const add = db.prepare("INSERT INTO products(name,description,price,category,image) VALUES(?,?,?,?,?)");
  [
    ["सॉफ्ट टॉय","प्यारा सॉफ्ट टॉय (उदाहरण प्रोडक्ट)",299,"खिलौने","🧸"],
    ["गिफ्ट सेट","गिफ्ट देने के लिए (उदाहरण प्रोडक्ट)",249,"गिफ्ट","🎁"],
    ["स्टेशनरी किट","स्टेशनरी का सामान (उदाहरण प्रोडक्ट)",149,"स्टेशनरी","✏️"],
    ["पानी की बोतल","रोज़मर्रा के उपयोग के लिए (उदाहरण प्रोडक्ट)",199,"घर का सामान","🍼"]
  ].forEach(x=>add.run(...x));
}

app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"200kb"}));
app.use(express.urlencoded({extended:false}));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave:false, saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:1000*60*60*4}
}));
app.use(express.static(path.join(__dirname,"public")));

const adminOnly=(req,res,next)=>req.session.admin?next():res.status(401).json({error:"पहले एडमिन लॉगिन करें।"});
app.get("/api/products",(req,res)=>{
  res.json(db.prepare("SELECT id,name,description,price,category,image FROM products WHERE active=1 ORDER BY id DESC").all());
});
app.post("/api/orders",(req,res)=>{
  const {customer,phone,address,items}=req.body||{};
  if(typeof customer!=="string"||customer.trim().length<2||customer.length>80) return res.status(400).json({error:"सही नाम लिखें।"});
  if(typeof phone!=="string"||!/^[0-9+\-\s]{8,18}$/.test(phone)) return res.status(400).json({error:"सही मोबाइल नंबर लिखें।"});
  if(typeof address!=="string"||address.trim().length<8||address.length>500) return res.status(400).json({error:"पूरा पता लिखें।"});
  if(!Array.isArray(items)||items.length<1||items.length>30) return res.status(400).json({error:"कार्ट खाली है या बहुत बड़ा है।"});
  let total=0, clean=[];
  for(const row of items){
    const p=db.prepare("SELECT id,name,price FROM products WHERE id=? AND active=1").get(Number(row.id));
    const qty=Number(row.qty);
    if(!p||!Number.isInteger(qty)||qty<1||qty>20) return res.status(400).json({error:"प्रोडक्ट या मात्रा मान्य नहीं है।"});
    total += p.price*qty;
    clean.push({id:p.id,name:p.name,price:p.price,qty});
  }
  const result=db.prepare("INSERT INTO orders(customer,phone,address,items,total) VALUES(?,?,?,?,?)")
    .run(customer.trim(),phone.trim(),address.trim(),JSON.stringify(clean),total);
  const message=`नया Ritik Deals ऑर्डर #${result.lastInsertRowid}\n${clean.map(x=>`${x.name} × ${x.qty} — ₹${x.price*x.qty}`).join("\n")}\nकुल: ₹${total}\nनाम: ${customer}\nमोबाइल: ${phone}\nपता: ${address}`;
  res.json({ok:true,orderId:result.lastInsertRowid,total,whatsappUrl:`https://wa.me/${SHOP_WHATSAPP}?text=${encodeURIComponent(message)}`});
});
app.post("/api/admin/login",(req,res)=>{
  if(req.body.password!==ADMIN_PASSWORD) return res.status(401).json({error:"पासवर्ड सही नहीं है।"});
  req.session.admin=true; res.json({ok:true});
});
app.post("/api/admin/logout",adminOnly,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/admin/orders",adminOnly,(req,res)=>{
  const rows=db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 200").all();
  res.json(rows.map(x=>({...x,items:JSON.parse(x.items)})));
});
app.post("/api/admin/products",adminOnly,(req,res)=>{
  const {name,description="",price,category="अन्य",image="📦"}=req.body||{};
  const amount=Number(price);
  if(typeof name!=="string"||name.trim().length<2||name.length>100||!Number.isInteger(amount)||amount<0||amount>10000000)
    return res.status(400).json({error:"प्रोडक्ट नाम और कीमत जाँचें।"});
  const result=db.prepare("INSERT INTO products(name,description,price,category,image) VALUES(?,?,?,?,?)")
    .run(name.trim(),String(description).slice(0,500),amount,String(category).slice(0,60),String(image).slice(0,300));
  res.json({ok:true,id:result.lastInsertRowid});
});
app.patch("/api/admin/products/:id",adminOnly,(req,res)=>{
  const {active}=req.body||{};
  if(![0,1].includes(Number(active))) return res.status(400).json({error:"अमान्य स्थिति।"});
  db.prepare("UPDATE products SET active=? WHERE id=?").run(Number(active),Number(req.params.id));
  res.json({ok:true});
});
app.get("/api/health",(req,res)=>res.json({ok:true}));
app.listen(PORT,()=>console.log(`Ritik Deals running on port ${PORT}`));
