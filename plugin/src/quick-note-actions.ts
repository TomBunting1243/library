import type {App,TFile} from 'obsidian';
import type {HeaderActions} from './page-header';
import {ProductionEditCancelledError,ProductionEdits,productionTarget} from './production-edits';
import {captureQuickNoteOwner,openQuickNote,saveQuickNote} from './quick-note-modal';
import {splitMediaFrontmatter} from './media-frontmatter';
import {isTrackingFrontmatter,isTrackingKind,trackingWriteRetired} from './tracking-write-retired';

/** Personal callout ownership is independent of each kind's metadata/service capabilities. */
export function quickNoteActions(app:App,actions:HeaderActions,kindOf:(file:TFile)=>string,owner?:TFile):HeaderActions {
 if(actions.scopedBook)return actions;
 const edits=new ProductionEdits(app);
 const session=ProductionEdits.sessionGuard(app);
 const opening=owner&&ProductionEdits.forwardGuard(app,owner);
 const checkPreimage=(file:TFile)=>{
  if(owner&&owner!==file)throw new ProductionEditCancelledError();
  const forward=opening??ProductionEdits.forwardGuard(app,file);
  return (text:string)=>{
   if(isTrackingFrontmatter(splitMediaFrontmatter(text).fm))throw new ProductionEditCancelledError();
   forward(text);
  };
 };
 const capture=(file:TFile,runtimeActive?:()=>boolean)=>{
  const path=file.path,kind=kindOf(file);
  if(!productionTarget(file)||!kind)throw Error('Library: not a media note');
  if(trackingWriteRetired(app,file,kind))throw new ProductionEditCancelledError();
  const live=()=>session()&&runtimeActive?.()!==false;
  let active=true,lostTarget=false;
  const guard=()=>{
   if(!active||!live())return active=false;
   lostTarget=file.path!==path||app.vault.getFileByPath(path)!==file||kindOf(file)!==kind||trackingWriteRetired(app,file,kind);
   return active=!lostTarget;
  };
  return Object.assign(guard,{targetChanged:()=>lostTarget&&live()});
 };
 const quickNote=(file:TFile,value:string,before?:string,forward?:(()=>boolean)&{runtimeActive?:()=>boolean})=>{
  let active=forward;
  const guard=capture(file,()=>active?.()!==false);
  const save=saveQuickNote(app,file,file.basename,edits,value,before,guard,checkPreimage(file));
  const runtime=forward?.runtimeActive;
  // Only a confirmed save releases the sheet's forward guard. capture still checks
  // the original handle, path, role and session for every Undo.
  return runtime?save.then(undo=>{active=runtime;return undo;}):save;
 };
 return {...actions,
  supports:(name,kind)=>!isTrackingKind(kind)&&(name==='note:note'?Boolean(kind):actions.supports?.(name,kind)??false),
  quickNote,
  noteControls:(file,mode,invoking)=>mode==='note'
   ?openQuickNote(app,file,file.basename,edits,capture(file),checkPreimage(file),captureQuickNoteOwner(invoking))
   :actions.noteControls(file,mode),
 };
}
