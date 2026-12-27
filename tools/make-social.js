'use strict';
const {app}=require('electron');
const kind=process.argv.includes('--gif')?'gif':process.argv.includes('--screenshot')?'screenshot':'social';
app.whenReady().then(()=>require('../src/main/demoCapture').render(kind)).then(()=>app.quit(),()=>app.exit(1));
