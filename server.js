const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),url=require('node:url'),crypto=require('node:crypto');
const {db,logAction,DEPARTMENTS,BACKUP_DIR,createCollegeUser,loginUser}=require('./db');
const college=require('./college'); college.initCollegeTables();
const PORT=process.env.PORT||3000,ROOT=__dirname,MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
const sessions=new Map();
const send=(res,s,x)=>{res.writeHead(s,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(x))};
const body=req=>new Promise((ok,no)=>{let x='';req.on('data',c=>x+=c);req.on('end',()=>{try{ok(x?JSON.parse(x):{})}catch(e){no(Error('Invalid JSON body'))}});req.on('error',no)});
function auth(req){let t=req.headers.authorization||'',u=sessions.get(t.replace(/^Bearer /,''));if(!u)throw Error('Please login first');return u}
function students(cid,q){let c=['college_id=?'],p=[cid];if(q.search){c.push('(full_name LIKE ? OR roll_no LIKE ? OR email LIKE ? OR enrollment_id LIKE ?)');let s=`%${q.search}%`;p.push(s,s,s,s)}if(q.department){c.push('department=?');p.push(q.department)}if(q.year){c.push('year=?');p.push(+q.year)}if(q.section){c.push('section=?');p.push(q.section)}let w='WHERE '+c.join(' AND '),page=Math.max(1,+q.page||1),per=Math.min(100,Math.max(1,+q.perPage||20)),total=db.prepare(`SELECT COUNT(*) c FROM students ${w}`).get(...p).c,rows=db.prepare(`SELECT * FROM students ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...p,per,(page-1)*per);return{rows,total,page,perPage:per}}
function dashboard(cid){let total=db.prepare('SELECT COUNT(*) c FROM students WHERE college_id=?').get(cid).c,avgCgpa=db.prepare('SELECT ROUND(AVG(cgpa),2) a FROM students WHERE college_id=?').get(cid).a||0,avgAttendance=db.prepare('SELECT ROUND(AVG(attendance),1) a FROM students WHERE college_id=?').get(cid).a||0,low=db.prepare('SELECT COUNT(*) c FROM students WHERE college_id=? AND attendance<65').get(cid).c,dept=db.prepare('SELECT department,COUNT(*) count,ROUND(AVG(cgpa),2) avgCgpa FROM students WHERE college_id=? GROUP BY department ORDER BY count DESC').all(cid);return{totalStudents:total,departmentCount:dept.length,avgCgpa,avgAttendance,lowAttendanceCount:low,departments:dept,libraryBooks:db.prepare('SELECT COUNT(*) c FROM books WHERE college_id=?').get(cid).c,issuedBooks:db.prepare("SELECT COUNT(*) c FROM book_issues WHERE college_id=? AND status='Issued'").get(cid).c,feeSummary:college.feeSummary(cid)}}
async function api(req,res,p,q){
 if(req.method==='POST'&&p==='/api/auth/signup')try{let x=await body(req),u=createCollegeUser(x),token=crypto.randomBytes(32).toString('hex');sessions.set(token,u);return send(res,201,{token,user:u})}catch(e){return send(res,400,{error:e.message})}
 if(req.method==='POST'&&p==='/api/auth/login')try{let x=await body(req),u=loginUser(x.college_id,x.password),token=crypto.randomBytes(32).toString('hex');sessions.set(token,u);return send(res,200,{token,user:u})}catch(e){return send(res,401,{error:e.message})}
 if(req.method==='POST'&&p==='/api/auth/logout'){let t=(req.headers.authorization||'').replace(/^Bearer /,'');sessions.delete(t);return send(res,200,{ok:true})}
 let u;try{u=auth(req)}catch(e){return send(res,401,{error:e.message})}
 if(req.method==='GET'&&p==='/api/me')return send(res,200,u);
 if(req.method==='GET'&&p==='/api/dashboard')return send(res,200,dashboard(u.college_id));
 if(req.method==='GET'&&p==='/api/departments')return send(res,200,DEPARTMENTS);
 if(req.method==='GET'&&p==='/api/students')return send(res,200,students(u.college_id,q));
 if(req.method==='POST'&&p==='/api/students'){let x=await body(req);try{if(!x.full_name||!x.email||!x.roll_no||!x.enrollment_id||!x.department||!x.program)throw Error('Please fill all required student fields');let i=db.prepare(`INSERT INTO students(college_id,full_name,email,roll_no,enrollment_id,department,program,year,section,cgpa,attendance,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(u.college_id,x.full_name,x.email,x.roll_no,x.enrollment_id,x.department,x.program,+x.year||1,x.section||'A',+x.cgpa||0,+x.attendance||0,+x.attendance<65?'Low Attendance':(x.status||'Active'));logAction('STUDENT_CREATED',{id:Number(i.lastInsertRowid)},u.college_id);return send(res,201,db.prepare('SELECT * FROM students WHERE id=?').get(i.lastInsertRowid))}catch(e){return send(res,400,{error:e.message})}}
 let sm=p.match(/^\/api\/students\/(\d+)$/);if(req.method==='DELETE'&&sm){db.prepare('DELETE FROM students WHERE id=? AND college_id=?').run(+sm[1],u.college_id);return send(res,200,{ok:true})}
 if(req.method==='GET'&&p==='/api/books')return send(res,200,college.books(u.college_id,q.search||''));
 if(req.method==='POST'&&p==='/api/books')try{return send(res,201,college.addBook(u.college_id,await body(req)))}catch(e){return send(res,400,{error:e.message})}
 let bm=p.match(/^\\/api\\/books\\/(\\d+)$/);if(req.method==='PUT'&&bm)try{return send(res,200,college.updateBook(u.college_id,+bm[1],await body(req)))}catch(e){return send(res,400,{error:e.message})}

 if(req.method==='GET'&&p==='/api/issues')return send(res,200,college.issues(u.college_id));
 let ir=p.match(/^\\/api\\/issues\\/(\\d+)\\/renew$/);if(req.method==='POST'&&ir)try{return send(res,200,college.renewBook(u.college_id,+ir[1],await body(req)))}catch(e){return send(res,400,{error:e.message})}

 if(req.method==='POST'&&p==='/api/issues')try{return send(res,201,college.issueBook(u.college_id,await body(req)))}catch(e){return send(res,400,{error:e.message})}
 let im=p.match(/^\/api\/issues\/(\d+)\/return$/);if(req.method==='POST'&&im)try{return send(res,200,college.returnBook(u.college_id,+im[1],await body(req)))}catch(e){return send(res,400,{error:e.message})}
 if(req.method==='GET'&&p==='/api/fees/chart')return send(res,200,college.feeChart(u.college_id));
 if(req.method==='GET'&&p==='/api/fees/payments')return send(res,200,college.payments(u.college_id,q.search||''));
 if(req.method==='GET'&&p==='/api/fees/summary')return send(res,200,college.feeSummary(u.college_id));
 if(req.method==='GET'&&p==='/api/fees/monthly')return send(res,200,college.monthlyFees(u.college_id));
 if(req.method==='GET'&&p==='/api/fees/student-balances')return send(res,200,college.studentFeeBalances(u.college_id));

 if(req.method==='POST'&&p==='/api/fees/payments')try{return send(res,201,college.addPayment(u.college_id,await body(req)))}catch(e){return send(res,400,{error:e.message})}
 if(req.method==='GET'&&p==='/api/audit')return send(res,200,db.prepare('SELECT * FROM audit_log WHERE college_id=? ORDER BY id DESC LIMIT 50').all(u.college_id));
 if(req.method==='GET'&&p==='/api/backups')return send(res,200,db.prepare('SELECT * FROM backups ORDER BY id DESC').all());
 if(req.method==='POST'&&p==='/api/backups'){let x=await body(req),pin=db.prepare('SELECT value FROM settings WHERE key=?').get('backup_pin');if(x.pin!==pin.value)return send(res,401,{error:'Incorrect security PIN'});let ss=db.prepare('SELECT * FROM students WHERE college_id=?').all(u.college_id),name=`CV_Backup_${u.college_id}_${Date.now()}.json`,data=JSON.stringify({createdAt:new Date().toISOString(),college:u.college_name,students:ss},null,2);fs.writeFileSync(path.join(BACKUP_DIR,name),data);let i=db.prepare('INSERT INTO backups(filename,student_count,size_bytes) VALUES(?,?,?)').run(name,ss.length,Buffer.byteLength(data));logAction('BACKUP_CREATED',{name},u.college_id);return send(res,201,db.prepare('SELECT * FROM backups WHERE id=?').get(i.lastInsertRowid))}
 return send(res,404,{error:'Not found'});
}
function staticFile(req,res,p){let f=path.resolve(ROOT,'.'+(p==='/'?'/index.html':p));if(!f.startsWith(ROOT+path.sep))return res.writeHead(403).end();fs.readFile(f,(e,d)=>{if(e)return res.writeHead(404).end('Not found');res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'});res.end(d)})}
http.createServer(async(req,res)=>{let x=url.parse(req.url,true);try{x.pathname.startsWith('/api/')?await api(req,res,x.pathname,x.query):staticFile(req,res,x.pathname)}catch(e){send(res,500,{error:e.message})}}).listen(PORT,'0.0.0.0',()=>console.log(`CampusVault running on ${PORT}`));