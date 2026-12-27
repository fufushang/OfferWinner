'use strict';
const {app}=require('electron');
app.whenReady().then(()=>require('../src/main/demoCapture').render('icon')).then(()=>app.quit(),()=>app.exit(1));
