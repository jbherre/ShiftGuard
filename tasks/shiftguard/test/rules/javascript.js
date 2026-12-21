const cp = require('child_process');
const crypto = require('crypto');

function handler(req, db, el) {
  const user = req.query.name;

  // ruleid: sg-js-code-injection
  eval(user);
  // ruleid: sg-js-code-injection
  new Function('a', user);
  // ok: sg-js-code-injection
  setTimeout(() => console.log('tick'), 10);
  // ok: sg-js-code-injection
  eval('1 + 1');
  // ruleid: sg-js-code-injection
  setTimeout('run(' + user + ')', 10);

  // ruleid: sg-js-command-injection
  cp.exec('ls ' + user);
  // ruleid: sg-js-command-injection
  cp.execSync(`git log ${user}`);
  // ok: sg-js-command-injection
  cp.execFile('git', ['log', user]);
  // ok: sg-js-command-injection
  /ab+c/.exec(user);

  // ruleid: sg-js-sql-injection
  db.query(`SELECT * FROM users WHERE name = '${user}'`);
  // ruleid: sg-js-sql-injection
  db.query("SELECT * FROM users WHERE name = '" + user + "'");
  // ok: sg-js-sql-injection
  db.query('SELECT * FROM users WHERE name = $1', [user]);

  // ruleid: sg-js-tls-verification-disabled
  const agent = new https.Agent({ rejectUnauthorized: false });
  // ruleid: sg-js-tls-verification-disabled
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

  // ruleid: sg-js-weak-hash
  crypto.createHash('md5').update(user);
  // ok: sg-js-weak-hash
  crypto.createHash('sha256').update(user);

  // ruleid: sg-js-dom-xss
  el.innerHTML = user;
  // ok: sg-js-dom-xss
  el.innerHTML = '<b>static</b>';
  // ok: sg-js-dom-xss
  el.textContent = user;

  // ruleid: sg-js-insecure-random-token
  const resetToken = Math.random().toString(36).slice(2);
  // ok: sg-js-insecure-random-token
  const jitter = Math.random() * 100;
  // ok: sg-js-insecure-random-token
  const sessionId = crypto.randomUUID();
  return [agent, resetToken, jitter, sessionId];
}
