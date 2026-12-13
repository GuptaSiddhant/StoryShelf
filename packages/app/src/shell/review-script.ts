/**
 * Review workspace behavior: comparison sources, list filters, keyboard review, and the shortcuts
 * dialog. The comparison stage itself (modes, zoom, sliders, wipe, flip, synchronised scrolling and
 * its keys) is the `<shelf-compare>` element (`ui/compare-stage.element.ts`, spike #1660). Runs inside the
 * shell's once-only closure (`inits`, `shell` are in scope).
 */
export function reviewScript(): string {
  return [stateHelpers(), clickControls(), keyboardShortcuts()].join("\n");
}

/** Pressed state of a segmented group (source and filter switches; the stage presses its own). */
function stateHelpers(): string {
  return `
    function press(group,value){
      if(!group) return;
      group.querySelectorAll('[data-view-value]').forEach(function(b){
        b.setAttribute('aria-pressed', b.getAttribute('data-view-value')===value ? 'true' : 'false');
      });
    }`;
}

/** Delegated clicks: source and filter segments (the stage handles its own mode and zoom). */
function clickControls(): string {
  return `
    function openShortcuts(){
      var dialog=document.querySelector('dialog[data-shortcuts]');
      if(dialog&&typeof dialog.showModal==='function'&&!dialog.open){ dialog.showModal(); }
    }
    function chooseSource(btn,value){
      var root=btn.closest('[data-compare-sources]');
      if(!root) return;
      root.querySelectorAll('[data-compare-source]').forEach(function(pane){
        pane.hidden = pane.getAttribute('data-compare-source')!==value;
      });
      press(btn.closest('[data-compare-source-switch]'),value);
    }
    function chooseSegment(btn){
      var value=btn.getAttribute('data-view-value');
      if(btn.closest('[data-compare-source-switch]')){ chooseSource(btn,value); }
      else if(btn.closest('[data-filter-switch]')){
        var list=document.querySelector('[data-diff-nav]');
        if(list){ list.setAttribute('data-filter',value); }
        press(btn.closest('[data-filter-switch]'),value);
      }
    }
    document.addEventListener('click',function(e){
      var t=e.target instanceof Element ? e.target : null;
      if(!t) return;
      var btn=t.closest('[data-view-value]');
      if(btn){ chooseSegment(btn); }
    });`;
}

/** Global review shortcuts; ignored while typing or with modifier keys held. Stage keys are the element's. */
function keyboardShortcuts(): string {
  return `
    function typing(target){
      return target instanceof HTMLElement &&
        (target.tagName==='INPUT'||target.tagName==='TEXTAREA'||target.tagName==='SELECT'||target.isContentEditable);
    }
    function press1(selector){
      var el=document.querySelector(selector);
      if(el&&!el.disabled){ el.click(); return true; }
      return false;
    }
    function stepBrowser(dir){
      var tabs=[].slice.call(document.querySelectorAll('[data-browser-tabs] a'));
      var at=tabs.findIndex(function(a){ return a.getAttribute('aria-current')==='page'; });
      var target=at===-1?null:tabs[at+dir];
      if(target){ target.click(); return true; }
      return false;
    }
    function handleKey(key){
      if(key==='['||key===']') return stepBrowser(key===']'?1:-1);
      if(key==='j'||key==='ArrowRight') return press1('[data-snap-next]');
      if(key==='k'||key==='ArrowLeft') return press1('[data-snap-prev]');
      if(key==='a'||key==='A') return press1('[data-approve]');
      if(key==='r'||key==='R') return press1('[data-reject]');
      if(key==='?'){ openShortcuts(); return true; }
      return false;
    }
    document.addEventListener('keydown',function(e){
      if(e.metaKey||e.ctrlKey||e.altKey||typing(e.target)) return;
      // A focused image pane scrolls with the arrow keys: leave them to it (j and k still step snapshots).
      if(e.key.indexOf('Arrow')===0&&e.target instanceof Element&&e.target.closest('.stage__pane')) return;
      if(!document.querySelector('shelf-compare')||document.querySelector('dialog[open]')) return;
      if(handleKey(e.key)){ e.preventDefault(); }
    });`;
}
