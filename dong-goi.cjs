// Đóng gói bản trình chiếu ngoại tuyến từ đúng các tài nguyên của index.html.
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const html = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_,file)=>'<style>\n'+read(file)+'</style>')
  .replace(/<script src="([^"]+)"><\/script>/g, (_,file)=>{
    const script=read(file).replace(/<\/script/gi,'<\\/script');
    return '<script>\n'+script+'\n</script>';
  });
fs.writeFileSync(path.join(__dirname,'Mo-phong-cua-tu-dong.html'),html);
console.log('Đã tạo Mo-phong-cua-tu-dong.html');
