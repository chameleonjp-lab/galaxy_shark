/* Result sharing uses only the finalized, localized copy already shown in the result modal. */
(() => {
  'use strict';
  const labels={
    ja:['画像を保存','Xの投稿画面を開く','画像を準備中です。','保存した画像はXの投稿に添付できます。','画像を作れなかったため、本文を共有できます。'],
    en:['Save image','Open X composer','Preparing the image…','Attach the saved image in X.','Image unavailable. You can still share the text.'],
    es:['Guardar imagen','Abrir publicación en X','Preparando imagen…','Adjunta la imagen guardada en X.','No hay imagen. Puedes compartir el texto.'],
    'pt-BR':['Salvar imagem','Abrir publicação no X','Preparando a imagem…','Anexe a imagem salva no X.','Imagem indisponível. Você ainda pode compartilhar o texto.'],
    'zh-Hans':['保存图片','打开 X 发布页','正在准备图片…','可在 X 中附上已保存的图片。','无法生成图片，仍可分享文字。'],
    fr:['Enregistrer l’image','Ouvrir l’éditeur de X','Préparation de l’image…','Joignez l’image enregistrée dans X.','Image indisponible. Le texte peut être partagé.'],
    de:['Bild speichern','X-Beitrag öffnen','Bild wird vorbereitet…','Gespeichertes Bild auf X anhängen.','Bild nicht verfügbar. Text kann geteilt werden.'],
    ko:['이미지 저장','X 작성 화면 열기','이미지 준비 중…','저장한 이미지를 X에 첨부하세요.','이미지는 사용할 수 없지만 텍스트는 공유할 수 있습니다.'],
    ru:['Сохранить изображение','Открыть редактор X','Подготовка изображения…','Прикрепите сохранённое изображение в X.','Изображение недоступно. Текст можно отправить.'],
    it:['Salva immagine','Apri pubblicazione su X','Preparazione immagine…','Allega l’immagine salvata al post su X.','Immagine non disponibile. Puoi condividere il testo.'],
    'zh-Hant':['儲存圖片','開啟 X 發文頁面','正在準備圖片…','可在 X 中附加已儲存的圖片。','無法產生圖片，仍可分享文字。'],
    id:['Simpan gambar','Buka kiriman X','Menyiapkan gambar…','Lampirkan gambar yang disimpan di X.','Gambar tidak tersedia. Teks masih bisa dibagikan.'],
    tr:['Görseli kaydet','X gönderisini aç','Görsel hazırlanıyor…','Kayıtlı görseli X’te gönderiye ekleyin.','Görsel kullanılamıyor. Metni paylaşabilirsiniz.'],
    vi:['Lưu ảnh','Mở trình soạn trên X','Đang chuẩn bị ảnh…','Đính kèm ảnh đã lưu trên X.','Không có ảnh. Bạn vẫn có thể chia sẻ văn bản.'],
    th:['บันทึกรูปภาพ','เปิดหน้าเขียนโพสต์บน X','กำลังเตรียมรูปภาพ…','แนบภาพที่บันทึกไว้กับโพสต์บน X','สร้างภาพไม่ได้ แต่ยังแชร์ข้อความได้']
  };
  const width=1000, ink='#050508', red='#D50000', yellow='#FFE600', paper='#FFFDF0', shadow=8;
  const fontFamily='system-ui, "Noto Sans CJK JP", sans-serif';
  function draw(data, lang) {
    const canvas=document.createElement('canvas');canvas.width=width;
    const c=canvas.getContext('2d');if(!c)throw Error('canvas unavailable');
    const segment=(type)=>typeof Intl.Segmenter==='function'?new Intl.Segmenter(lang,{granularity:type}):null;
    const words=segment('word'), chars=segment('grapheme');
    const parts=(x,s)=>s?[...s.segment(x)].map(p=>p.segment):Array.from(x);
    const font=(size,weight)=>`${weight} ${size}px ${fontFamily}`;
    const text=[], boxes=[];
    let y=113;
    function layout(value,x,top,size,weight,color,limit,{outline=0, strong=false}={}) {
      let chosen=size; c.font=font(chosen,weight);
      if(strong && c.measureText(value).width>limit){
        chosen=Math.max(26,Math.floor(size*limit/c.measureText(value).width));c.font=font(chosen,weight);
      }
      const split=(words?parts(value,words):value.split(/(\s+)/u))
        .flatMap(p=>c.measureText(p).width>limit?parts(p,chars):[p]);
      let line='';
      const add=(t)=>{
        if(!t.trim())return;
        text.push({t:t.trimEnd(),x,y:top,font:font(chosen,weight),color,outline});
        top+=Math.ceil(chosen*1.35);
      };
      for(const p of split){
        if(line&&c.measureText(line+p).width>limit){add(line);line=p.trimStart();}
        else line+=line?p:p.trimStart();
      }
      add(line);return top;
    }
    y=layout(data.title,500,y,49,950,ink,745);y+=12;
    y=layout(data.headline,500,y,49,950,'#FF274F',840,{outline:4});
    y=layout(data.sub,500,y+8,27,750,ink,810);y+=35;
    c.font=font(37,900);
    const rankWidth=Math.min(760,Math.max(240,Math.ceil(c.measureText(data.rank).width+72)));
    const stampY=y;
    // Rank text is drawn later in the same tilted frame.
    y=layout(data.rank,500,stampY+15,37,900,red,rankWidth-42,{strong:true});
    const stampH=y-stampY+10;
    y+=43;
    function group(rows,fullWidth=false,hero=false,skills=false){
      const startY=y;
      const dimensions=fullWidth?[[74,852]]:[[74,414],[512,414]];
      const ends=rows.map(({label,value},i)=>{
        const [left,w]=dimensions[i],x=left+w/2;
        let z=layout(label,x,startY+18,hero?26:23,790,ink,w-42);
        const items=skills?value.split(/\s*[・•]\s*/u):[];
        if(items.length===4){
          const mark=value.includes('•')?' • ':'・';
          z=layout(items.slice(0,2).join(mark),x,z+5,34,900,red,w-42,{strong:true});
          z=layout(items.slice(2).join(mark),x,z,34,900,red,w-42,{strong:true});
        }else{
          z=layout(value,x,z+3,hero?81:fullWidth?33:42,900,red,w-42,{strong:hero||!fullWidth});
        }
        return [left,w,z];
      });
      const end=Math.max(...ends.map(p=>p[2]))+16;
      for(const [left,w] of ends)boxes.push({left,y:startY,w,h:end-startY,hero});
      y=end+21;
    }
    group([data.score],true,true);
    group(data.rows.slice(0,2));
    group(data.rows.slice(2,4));
    group([data.rows[4]],true);
    group([data.rows[5]],true,false,true);

    canvas.height=y+48;
    c.fillStyle='#081127';c.fillRect(0,0,width,canvas.height);
    c.fillStyle=ink;c.fillRect(35,36,width-56,canvas.height-55);
    c.fillStyle=paper;c.fillRect(25,25,width-57,canvas.height-56);
    c.strokeStyle=ink;c.lineWidth=7;c.strokeRect(25,25,width-57,canvas.height-56);
    c.save();
    c.beginPath();c.rect(29,29,width-65,canvas.height-64);c.clip();
    c.fillStyle='rgba(5,5,8,.095)';
    for(let a=40;a<width-31;a+=14)for(let b=40;b<canvas.height-30;b+=14){
      c.beginPath();c.arc(a,b,1.5,0,Math.PI*2);c.fill();
    }
    c.restore();
    for(const box of boxes){
      const {left,y,w,h,hero}=box;
      c.fillStyle=ink;c.fillRect(left+shadow,y+shadow,w,h);
      if(hero){
        const gradient=c.createLinearGradient(left,y,left+w,y);
        gradient.addColorStop(0,yellow);gradient.addColorStop(1,'#FF9E00');c.fillStyle=gradient;
      }else c.fillStyle=yellow;
      c.fillRect(left,y,w,h);c.lineWidth=5;c.strokeStyle=ink;c.strokeRect(left,y,w,h);
    }
    // Same shark mark as the game's embedded site icon, not substitute artwork.
    c.save();c.translate(470,44);c.scale(.94,.94);
    c.fillStyle=yellow;c.beginPath();c.roundRect(0,0,64,64,12);c.fill();
    c.fillStyle='#1b4d89';c.strokeStyle=ink;c.lineWidth=3;
    for(const p of ['M8 40 Q30 14 56 30 L46 34 L56 44 Q30 52 8 40 Z','M30 22 L36 8 L40 24 Z']){
      const shape=new Path2D(p);c.fill(shape);c.stroke(shape);
    }
    c.restore();
    const stampCenter=stampY+stampH/2;
    c.save();c.translate(500,stampCenter);c.rotate(-.09);c.translate(-500,-stampCenter);
    c.strokeStyle='#FF1744';c.lineWidth=6;c.strokeRect(500-rankWidth/2,stampY,rankWidth,stampH);
    c.textBaseline='top';c.textAlign='center';
    for(const line of text.filter(a=>a.y>=stampY&&a.y<stampY+stampH)){
      c.font=line.font;c.fillStyle=line.color;c.fillText(line.t,line.x,line.y);
    }
    c.restore();
    c.textBaseline='top';c.textAlign='center';
    for(const line of text.filter(a=>a.y<stampY||a.y>=stampY+stampH)){
      c.font=line.font;c.fillStyle=line.color;
      if(line.outline){
        c.lineWidth=line.outline*2;c.strokeStyle=ink;c.lineJoin='round';c.strokeText(line.t,line.x,line.y);
      }
      c.fillText(line.t,line.x,line.y);
    }
    return canvas;
  }

  const modal=document.getElementById('result-modal'), area=document.getElementById('result-image-fallback');
  const note=area.querySelector('[role="status"]'), save=area.querySelector('[download]'), compose=area.querySelector('[target="_blank"]');
  let current=null, version=0;
  function clear(){
    version++;
    if(current?.href)URL.revokeObjectURL(current.href);
    current=null;area.hidden=true;note.textContent='';
    save.hidden=true;save.removeAttribute('href');compose.removeAttribute('href');
  }
  function setVisibility(alive){
    if(alive!==current || !modal.classList.contains('active'))return;
    const label=labels[alive.lang]||labels.en;
    note.textContent=alive.href?label[3]:alive.failure?label[4]:label[2];
    save.hidden=!alive.href;area.hidden=false;
  }
  function prepare({lang,text,url}){
    clear();
    const live={lang,text,url,busy:false,file:null,href:null,failure:false};
    current=live; const token=version;
    const label=labels[lang]||labels.en;
    save.textContent=label[0];compose.textContent=label[1];
    compose.href='https://x.com/intent/tweet?'+new URLSearchParams({text,url});
    const title=lang==='ja'?'ギャラクシーシャーク':'GALAXY SHARK';
    const get=id=>document.getElementById(id);
    const cell=id=>({label:get(id).parentElement.querySelector('.stat-cell-label').textContent.trim(),value:get(id).textContent.trim()});
    const data={
      title,rank:get('result-rank').textContent.trim(),headline:get('result-headline').textContent.trim(),
      sub:get('result-sub').textContent.trim(),score:cell('res-score'),
      rows:['res-time','res-len','res-mass','res-yen','res-combo','res-skill'].map(cell)
    };
    const fail=()=>{if(current===live){live.failure=true;if(!area.hidden)setVisibility(live);}};
    const ready=()=>{
      if(token!==version)return;
      try{
        draw(data,lang).toBlob(blob=>{
          if(token!==version)return;
          if(!blob)return fail();
          try{
            live.href=URL.createObjectURL(blob);save.href=live.href;
            if(typeof File==='function')live.file=new File([blob],save.download,{type:'image/png'});
            if(!area.hidden)setVisibility(live);
          }catch{fail();}
        },'image/png');
      }catch{fail();}
    };
    if(document.fonts?.status==='loading')document.fonts.ready.then(ready,ready);
    else ready();
  }
  function share(){
    const live=current;
    if(!live||live.busy||!modal.classList.contains('active'))return;
    const payload={files:live.file?[live.file]:[],text:live.text,url:live.url};
    let supported=false;
    try{supported=!!live.file && typeof navigator.share==='function' && navigator.canShare?.({files:payload.files})===true && navigator.canShare(payload)===true;}catch{}
    if(!supported){
      setVisibility(live);
      if(live.href){save.click();compose.click();}
      return;
    }
    live.busy=true;
    const finish=(error)=>{
      live.busy=false;
      if(error&&error.name!=='AbortError')setVisibility(live);
    };
    try{Promise.resolve(navigator.share(payload)).then(()=>finish(),finish);}catch(error){finish(error);}
  }
  window.GalaxyResultShare={prepare,clear,share};
})();
