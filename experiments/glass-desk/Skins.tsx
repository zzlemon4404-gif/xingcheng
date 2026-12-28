import React from "react";
import { Check, Sun, Moon, Layers } from "lucide-react";
import "./skins.css";

type Skin = { id:string; label:string; dark:boolean; base:string; pane:string; tint:string; ink:string };
const make = (id:string,label:string,dark:boolean,base:string,pane:string,tint:string,ink:string):Skin =>
  ({id,label,dark,base,pane,tint,ink});

export const skins = [
  make("pearl","冰川雾蓝",false,"#F5F5F3","#DCE3E9","#52728D","#192d3c"),
  make("prism","棱镜蓝白",false,"#eaf3ff","#afcef6","#155dd8","#12233e"),
  make("silver","银蓝流光",false,"#e8edee","#c1d1e2","#205cac","#172a43"),
  make("neutral","云白",false,"#ffffff","#e9e9ec","#515ccc","#28292e"),
  make("carbon","炭黑香槟",true,"#1C1B19","#353431","#C2AA83","#f3f1eb"),
  make("ocean","深海蓝",true,"#111c30","#1b365b","#85baff","#eff7ff"),
  make("slate","石墨蓝",true,"#09182b","#24384b","#9fc6e2","#e2ebf5"),
  make("mono","墨黑",true,"#101113","#242529","#A7AEFF","#E5E5E7"),
  make("teal","翡翠夜",true,"#041c1c","#103a39","#ffe6cb","#f6f2df"),
  make("midnight","午夜鸢尾",true,"#121225","#2b2a4b","#bdb4ff","#eeefff"),
  make("ember","余烬",true,"#211315","#46272a","#efb184","#faece4"),
  make("rose","夜蔷薇",true,"#1a0f15","#422433","#ffd4e1","#fbedf1"),
];
export function saved(dark:boolean){
  const chosen = localStorage.getItem("skin-"+dark);
  const fallback = dark ? "carbon" : "silver";
  return skins.find(s=>s.dark===dark && s.id===chosen) ?? skins.find(s=>s.id===fallback)!;
}
export function swatch(s:Skin){
  return {"--sw-base":s.base,"--sw-pane":s.pane,"--sw-tint":s.tint,"--sw-ink":s.ink} as React.CSSProperties;
}
const glassNames = ["轻雾", "柔透", "晶透", "清澈"];
export function SkinPicker({active,preview,apply,cancel,level,previewGlass}:{
  level:number; previewGlass:(value:number)=>void;
  active:Skin;preview:(skin:Skin)=>void;apply:()=>void;cancel:()=>void
}){
  return <>
    {[false,true].map(d=><section className="skin-section" key={String(d)}>
      <h3>{d?<Moon/>:<Sun/>}{d?"深色":"浅色"}</h3>
      <div className="skin-grid">{skins.filter(s=>s.dark===d).map(s=>
        <button key={s.id} className="skin-option" style={swatch(s)} aria-pressed={active===s}
          onClick={()=>preview(s)} aria-label={s.label}>
          <span className="skin-art" aria-hidden="true">
            <i/><i/><i/><i/>
            {active===s&&<b><Check size={13} strokeWidth={3}/></b>}
          </span>
          <span>{s.label}</span>
        </button>)}</div>
    </section>)}
    <section className="glass-setting">
      <h3><Layers/>玻璃质感<span>{level === 1 ? "原版" : level === 3 ? "推荐" : ""}</span></h3>
      <input type="range" aria-label="玻璃质感" min="1" max="4" step="1"
        aria-valuetext={glassNames[level-1]} value={level}
        onChange={e=>previewGlass(e.currentTarget.valueAsNumber)}
        style={{"--fill": ((level-1)*100/3)+"%"} as React.CSSProperties} />
      <div>{glassNames.map((name,i)=>
        <button type="button" key={name} aria-pressed={level===i+1}
          onClick={()=>previewGlass(i+1)}>{name}</button>
      )}</div>
    </section>
    <div className="skin-actions"><span aria-live="polite">{active.label}</span>
      <button onClick={cancel}>取消</button><button onClick={apply}>应用外观</button>
    </div>
  </>;
}
