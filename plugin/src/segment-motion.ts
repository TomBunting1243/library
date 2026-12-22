import {animateDecoration} from './motion-runtime';
import {libraryMotionReduced} from './motion-preference';
// A segmented control's thumb slides from the old choice to the new one, so the change explains itself. One delegated
// listener covers every .library-segmented, whatever paints it: the choice flips in the click or in the frame after it,
// and the thumb (the button's ::before) animates in from where it was. Reduce Motion: the choice just changes.
const ON='.library-segment.is-on';
export function slideSegmentOnClick(event:MouseEvent):void{
 const button=(event.target as Element|null)?.closest?.('.library-segment');const group=button?.closest('.library-segmented');if(!group)return;
 const from=group.querySelector(ON),win=group.ownerDocument.defaultView;if(!from||!win)return;
 const was=from.getBoundingClientRect();
 win.requestAnimationFrame(()=>{
  const to=group.querySelector<HTMLElement>(ON);if(!to||to===from||typeof to.animate!=='function'||libraryMotionReduced(to))return;
  const now=to.getBoundingClientRect();
  void animateDecoration(to, [{transformOrigin:'0 0',transform:`translate(${was.left-now.left}px,${was.top-now.top}px) scaleX(${now.width?was.width/now.width:1})`},{transformOrigin:'0 0',transform:'none'}],{duration:220,easing:'cubic-bezier(.4,0,.2,1)',pseudoElement:'::before'});
 });
}
