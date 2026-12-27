'use strict';
// This self-contained sample never reads a profile, an account, or a live transcript.
exports.page = (social=false)=>`<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box}body{margin:0;background:#faf8f1;color:#193d33;font:21px/1.52 "Segoe UI",sans-serif;padding:54px 78px}
header{display:flex;align-items:center;font:bold 30px Georgia;gap:12px}
b{background:#245442;color:#faf8f1;padding:10px 8px;font:italic bold 24px Georgia;border-radius:5px}
small{margin-left:auto;font:18px "Segoe UI";color:#53695e}
main{margin-top:62px;display:grid;grid-template-columns:1fr 1.25fr;gap:54px;align-items:center}
article{background:#fffef8;border:1px solid #cccfc2;padding:40px;border-radius:12px;min-height:360px}
h1{font:normal 58px/1.1 Georgia;margin:10px 0 30px;letter-spacing:-1px}
label{font-size:15px;color:#a74627;letter-spacing:2px;text-transform:uppercase;font-weight:600}
p{color:#53695e}strong{display:block;margin-top:20px}
</style><header><b>OW</b> OfferWinner <small>offerwinner.com</small></header>
<main><section><label>${social?'Interview practice':'Practice notebook'}</label>
<h1>Build a solution.<br>Explain your thinking.</h1><p>Interview notes, coding practice<br>and meeting transcripts.</p></section>
<article><label>Practice question</label>
<strong>How would you keep a retry from placing a second order?</strong>
<p id="sample">Give each purchase a stable ID. Store that ID with the order in a single transaction. A retry returns the saved result.</p>
</article></main></html>`;
