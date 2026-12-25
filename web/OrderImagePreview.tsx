import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentProps,type MouseEvent,type PointerEvent as ReactPointerEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ChevronLeft,ChevronRight,Download,RotateCcw,X,ZoomIn,ZoomOut} from 'lucide-react';
import type {OrderImageStatus} from './api';
import './image-preview.css';

export const IMAGE_HOVER_PREVIEW_SIZE=320;
const IMAGE_HOVER_PREVIEW_GAP=12;
const IMAGE_HOVER_PREVIEW_MARGIN=8;
const IMAGE_HOVER_PREVIEW_MAX_ANCHOR=240;
const MIN_ZOOM=0.05;
const ZOOM_STEP=1.2;

export type PreviewImage={url:string;name?:string};
export type ViewerSession={images:PreviewImage[];index:number};

type HoverSession={url:string;left:number;top:number;size:number;anchor:HTMLImageElement};

export type OrderImagePreviewApi={
 open:(image:PreviewImage,gallery?:{images:PreviewImage[];index?:number})=>void;
 close:()=>void;
 showHover:(anchor:HTMLImageElement)=>void;
 hideHover:()=>void;
};

const OrderImagePreviewContext=createContext<OrderImagePreviewApi|null>(null);

function canUseHoverPreview(){
 return typeof window!=='undefined'&&window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export function shouldShowImageHoverPreview(anchor:{width:number;height:number}){
 return Math.min(anchor.width,anchor.height)<IMAGE_HOVER_PREVIEW_MAX_ANCHOR;
}

export function positionImageHoverPreview(anchor:{left:number;right:number;top:number;bottom:number;width:number;height:number},viewport:{width:number;height:number},size=IMAGE_HOVER_PREVIEW_SIZE){
 const gap=IMAGE_HOVER_PREVIEW_GAP;
 const margin=IMAGE_HOVER_PREVIEW_MARGIN;
 const spaceRight=viewport.width-anchor.right-gap-margin;
 const spaceLeft=anchor.left-gap-margin;
 const placeRight=spaceRight>=size||spaceRight>=spaceLeft;
 const unclampedLeft=placeRight?anchor.right+gap:anchor.left-size-gap;
 const left=Math.min(Math.max(margin,unclampedLeft),Math.max(margin,viewport.width-size-margin));
 const unclampedTop=anchor.top+(anchor.height-size)/2;
 const top=Math.min(Math.max(margin,unclampedTop),Math.max(margin,viewport.height-size-margin));
 return {left,top,placement:placeRight?'right' as const:'left' as const};
}

function ImageHoverOverlay({url,left,top,size,anchor}:HoverSession){
 const overlayRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  overlayRef.current?.showPopover?.();
 },[]);
 return createPortal(
  <div ref={overlayRef} popover="manual" data-image-hover-preview aria-hidden="true" className="wb-image-hover-preview" style={{left,top,width:size,height:size}}>
   <img src={url} alt="" className="wb-image-hover-img"/>
  </div>,
  anchor.closest('dialog[open]')??document.body
 );
}

function OrderImageViewer({session,onClose}:{session:ViewerSession;onClose:()=>void}){
 const [portal]=useState(()=>document.activeElement?.closest('dialog[open]')??document.body);
 const [index,setIndex]=useState(()=>Math.max(0,Math.min(session.index,session.images.length-1)));
 const image=session.images[index]??session.images[0]!;
 const hasGallery=session.images.length>1;
 const [zoom,setZoom]=useState(1);
 const [zoomInput,setZoomInput]=useState('100');
 const [offset,setOffset]=useState({x:0,y:0});
 const [dragging,setDragging]=useState(false);
 const viewportRef=useRef<HTMLDivElement>(null);
 const dialogRef=useRef<HTMLDivElement>(null);
 const closeButtonRef=useRef<HTMLButtonElement>(null);
 const zoomRef=useRef(1);
 const offsetRef=useRef({x:0,y:0});
 const dragRef=useRef<{pointerId:number;startX:number;startY:number;offsetX:number;offsetY:number}|null>(null);

 useEffect(()=>{
  setIndex(Math.max(0,Math.min(session.index,session.images.length-1)));
 },[session]);

 const resetView=useCallback(()=>{
  zoomRef.current=1;offsetRef.current={x:0,y:0};
  setZoom(1);setZoomInput('100');setOffset({x:0,y:0});
 },[]);

 useEffect(()=>{
  resetView();
 },[index,image.url,resetView]);

 const stepImage=useCallback((delta:-1|1)=>{
  if(session.images.length<=1)return;
  setIndex(current=>(current+delta+session.images.length)%session.images.length);
 },[session.images.length]);

 const applyZoom=useCallback((nextZoom:number,pointerX=0,pointerY=0)=>{
  const currentZoom=zoomRef.current;
  const clamped=Math.max(MIN_ZOOM,nextZoom);
  const ratio=clamped/currentZoom;
  const currentOffset=offsetRef.current;
  const nextOffset={
   x:currentOffset.x+(pointerX-currentOffset.x)*(1-ratio),
   y:currentOffset.y+(pointerY-currentOffset.y)*(1-ratio),
  };
  zoomRef.current=clamped;offsetRef.current=nextOffset;
  setZoom(clamped);setZoomInput(String(Math.round(clamped*100)));setOffset(nextOffset);
 },[]);

 useEffect(()=>{
  const previousFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
  closeButtonRef.current?.focus();
  return()=>{if(previousFocus?.isConnected)previousFocus.focus();};
 },[]);

 useEffect(()=>{
  const html=document.documentElement,body=document.body;
  const prevHtmlOverflow=html.style.overflow,prevBodyOverflow=body.style.overflow;
  const prevHtmlOverscroll=html.style.overscrollBehavior,prevBodyOverscroll=body.style.overscrollBehavior;
  html.style.overflow='hidden';body.style.overflow='hidden';
  html.style.overscrollBehavior='none';body.style.overscrollBehavior='none';
  const onWheel=(event:WheelEvent)=>{
   event.preventDefault();event.stopPropagation();
   if(event.deltaY===0)return;
   const viewport=viewportRef.current;if(!viewport)return;
   const rect=viewport.getBoundingClientRect();
   if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return;
   const pointerX=event.clientX-rect.left-rect.width/2;
   const pointerY=event.clientY-rect.top-rect.height/2;
   applyZoom(zoomRef.current*(event.deltaY<0?ZOOM_STEP:1/ZOOM_STEP),pointerX,pointerY);
  };
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();return;}
   if(hasGallery&&!(event.target instanceof HTMLInputElement)){
    if(event.key==='ArrowLeft'){event.preventDefault();event.stopPropagation();stepImage(-1);return;}
    if(event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();stepImage(1);return;}
   }
   if(event.key==='Tab'){
    const focusable=Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]),[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])')??[]);
    if(!focusable.length){event.preventDefault();return;}
    const first=focusable[0]!,last=focusable[focusable.length-1]!;
    if(event.shiftKey?document.activeElement===first:document.activeElement===last){event.preventDefault();(event.shiftKey?last:first).focus();}
   }
  };
  window.addEventListener('wheel',onWheel,{passive:false,capture:true});
  window.addEventListener('keydown',onKeyDown,true);
  return()=>{
   window.removeEventListener('wheel',onWheel,{capture:true});
   window.removeEventListener('keydown',onKeyDown,true);
   html.style.overflow=prevHtmlOverflow;body.style.overflow=prevBodyOverflow;
   html.style.overscrollBehavior=prevHtmlOverscroll;body.style.overscrollBehavior=prevBodyOverscroll;
  };
 },[applyZoom,hasGallery,onClose,stepImage]);

 const handlePointerDown=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(event.button!==0)return;
  if(event.target instanceof Element&&event.target.closest('button,a,input'))return;
  event.currentTarget.setPointerCapture(event.pointerId);
  const current=offsetRef.current;
  dragRef.current={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,offsetX:current.x,offsetY:current.y};
  setDragging(true);
 };
 const handlePointerMove=(event:ReactPointerEvent<HTMLDivElement>)=>{
  const drag=dragRef.current;if(!drag||drag.pointerId!==event.pointerId)return;
  const next={x:drag.offsetX+event.clientX-drag.startX,y:drag.offsetY+event.clientY-drag.startY};
  offsetRef.current=next;setOffset(next);
 };
 const handlePointerUp=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(dragRef.current?.pointerId===event.pointerId){dragRef.current=null;setDragging(false);}
 };
 const handleDoubleClick=(event:MouseEvent<HTMLDivElement>)=>{
  if(event.target instanceof Element&&event.target.closest('button,a,input'))return;
  const viewport=viewportRef.current;
  if(!viewport)return;
  if(Math.abs(zoomRef.current-1)>0.05){resetView();return;}
  const rect=viewport.getBoundingClientRect();
  applyZoom(2,event.clientX-rect.left-rect.width/2,event.clientY-rect.top-rect.height/2);
 };

 return createPortal(
  <div className="wb-image-viewer-backdrop" onClick={event=>{event.stopPropagation();onClose();}}>
   <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={image.name||'图片预览'} className="wb-image-viewer-dialog" onClick={event=>event.stopPropagation()}>
    <div className="wb-image-viewer-head">
     <div className="wb-image-viewer-tools">
      <button type="button" className="wb-viewer-btn" aria-label="缩小图片" title="缩小图片" onClick={()=>applyZoom(zoomRef.current/ZOOM_STEP)}><ZoomOut size={16}/></button>
      <label className="wb-viewer-zoom-input">
       <input aria-label="缩放比例" type="number" min="5" inputMode="decimal" value={zoomInput} onChange={event=>{const value=event.target.value;setZoomInput(value);const next=Number(value);if(value&&Number.isFinite(next)&&next>0)applyZoom(next/100);}} onBlur={()=>setZoomInput(String(Math.round(zoomRef.current*100)))}/>
       <span>%</span>
      </label>
      <button type="button" className="wb-viewer-btn" aria-label="放大图片" title="放大图片" onClick={()=>applyZoom(zoomRef.current*ZOOM_STEP)}><ZoomIn size={16}/></button>
      <button type="button" className="wb-viewer-btn" aria-label="重置缩放" title="重置缩放与位置" onClick={resetView}><RotateCcw size={15}/></button>
      {hasGallery&&<span className="wb-viewer-counter" aria-live="polite">{index+1} / {session.images.length}</span>}
      <a href={image.url} download={image.name||'图片'} className="wb-viewer-btn" aria-label={`下载 ${image.name||'图片'}`} title={`下载 ${image.name||'图片'}`}><Download size={15}/></a>
     </div>
     <span className="wb-viewer-title" title={image.name}>{image.name||'图片预览'}</span>
     <button type="button" ref={closeButtonRef} className="wb-viewer-btn wb-viewer-close" aria-label="关闭图片预览" onClick={onClose}><X size={18}/></button>
    </div>
    <div className="wb-image-viewer-body">
     <div ref={viewportRef} data-image-viewer-viewport className={`wb-image-viewer-viewport${dragging?' is-dragging':''}`} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onDoubleClick={handleDoubleClick}>
      <div className="wb-image-viewer-stage" style={{transform:`translate(-50%,-50%) translate3d(${offset.x}px,${offset.y}px,0)`}}>
       <img src={image.url} alt={image.name||'图片预览'} draggable={false} className="wb-image-viewer-img" style={{transform:`scale(${zoom})`}}/>
      </div>
      {hasGallery&&<>
       <button type="button" className="wb-viewer-step previous" aria-label="上一张图片" title="上一张（←）" onClick={()=>stepImage(-1)}><ChevronLeft size={22}/></button>
       <button type="button" className="wb-viewer-step next" aria-label="下一张图片" title="下一张（→）" onClick={()=>stepImage(1)}><ChevronRight size={22}/></button>
      </>}
     </div>
    </div>
   </div>
  </div>,
  portal
 );
}

export function OrderImagePreviewProvider({children}:{children:ReactNode}){
 const parent=useContext(OrderImagePreviewContext);
 const [viewer,setViewer]=useState<ViewerSession|null>(null);
 const [hover,setHover]=useState<HoverSession|null>(null);
 const viewerRef=useRef(viewer);
 viewerRef.current=viewer;

 const close=useCallback(()=>setViewer(null),[]);
 const hideHover=useCallback(()=>setHover(null),[]);
 const showHover=useCallback((anchor:HTMLImageElement)=>{
  const bounds=anchor.getBoundingClientRect();
  if(viewerRef.current||!anchor.naturalWidth||!canUseHoverPreview()||!shouldShowImageHoverPreview(bounds)){
   setHover(null);
   return;
  }
  const viewport={width:window.innerWidth,height:window.innerHeight};
  const size=Math.min(IMAGE_HOVER_PREVIEW_SIZE,viewport.width-16,viewport.height-16);
  const next=positionImageHoverPreview(bounds,viewport,size);
  setHover({url:anchor.currentSrc||anchor.src,anchor,left:next.left,top:next.top,size});
 },[]);
 const open=useCallback((image:PreviewImage,gallery?:{images:PreviewImage[];index?:number})=>{
  if(!image.url)return;
  setHover(null);
  if(gallery&&gallery.images.length){
   const valid=gallery.images.filter(item=>Boolean(item.url));
   const idx=gallery.index!==undefined?gallery.index:Math.max(0,valid.findIndex(item=>item.url===image.url));
   setViewer({images:valid.length?valid:[image],index:Math.max(0,idx)});
   return;
  }
  setViewer({images:[image],index:0});
 },[]);

 useEffect(()=>{
  if(parent||!hover)return;
  const hide=()=>setHover(null);
  const observer=new MutationObserver(()=>{if(!hover.anchor.isConnected)hide();});
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener('scroll',hide,true);
  window.addEventListener('resize',hide);
  return()=>{observer.disconnect();window.removeEventListener('scroll',hide,true);window.removeEventListener('resize',hide);};
 },[parent,hover]);

 const api=useMemo(()=>({open,close,showHover,hideHover}),[open,close,showHover,hideHover]);

 if(parent)return <>{children}</>;

 return <OrderImagePreviewContext.Provider value={api}>
  {children}
  {hover&&<ImageHoverOverlay {...hover}/>}
  {viewer&&<OrderImageViewer session={viewer} onClose={close}/>}
 </OrderImagePreviewContext.Provider>;
}

export function useOrderImagePreview(){
 return useContext(OrderImagePreviewContext);
}

export function BusinessImage(props:ComponentProps<'img'>){
 const preview=useOrderImagePreview();
 return <img {...props} data-business-image
  onMouseEnter={event=>preview?.showHover(event.currentTarget)}
  onMouseLeave={()=>preview?.hideHover()}
  onLoad={event=>{if(event.currentTarget.matches(':hover'))preview?.showHover(event.currentTarget);}}
  onClick={()=>preview?.hideHover()}/>;
}

export function OrderImageCell({url,alt,status,onView,download=true}:{url?:string|null;alt:string;status?:OrderImageStatus|null;onView?:()=>void;download?:boolean}){
 const preview=useOrderImagePreview();
 const [failedUrl,setFailedUrl]=useState<string|null>(null);

 if(!url)return <span className="order-image-status">{status||'暂无图片'}</span>;
 const failed=failedUrl===url;

 return <div className="wb-attachment-cell" data-order-attachment-cell>
  <div className="wb-attachment-tile">
   <button
    type="button"
    className={failed?'wb-attachment-failed':'wb-attachment-thumb'}
    title={failed?`${alt}读取失败，点击重试`:`${alt}（悬停预览，点击放大查看）`}
    aria-label={failed?`重新加载${alt}`:`查看${alt}`}
    onMouseDown={event=>{if(failed)event.preventDefault();}}
    onClick={event=>{
     event.stopPropagation();
     if(failed)setFailedUrl(null);
     else if(onView)onView();
     else preview?.open({url,name:alt});
    }}
   >
    {failed?<><span>读取失败</span><strong><RotateCcw size={13} aria-hidden="true"/>重试</strong></>
     :<BusinessImage key={url} src={url} alt={alt} loading="lazy" decoding="async" onError={()=>setFailedUrl(url)}/>}
   </button>
   {download&&!failed&&<a
    href={url}
    download={alt}
    title={`下载 ${alt}`}
    aria-label={`下载 ${alt}`}
    className="wb-attachment-download"
    onClick={event=>event.stopPropagation()}
    onMouseEnter={()=>preview?.hideHover()}
   >
    <Download size={12} aria-hidden="true"/>
   </a>}
  </div>
 </div>;
}
