/**
 * HTMX under the script policy (`middleware/security-headers.ts`), as a fragment of the client
 * script. HTMX re-creates every `<script>` it swaps in, and `'strict-dynamic'` trusts a script that
 * trusted code creates, so without a guard markup injected into a swapped answer would run:
 *
 * - `guardScripts` keeps only the scripts that open with the nonce of the answer's own policy
 *   header; any other becomes inert text. HTMX then gives the kept ones the nonce of this document
 *   (`inlineScriptNonce`; the browser hides a nonce from the attributes HTMX copies).
 * - Back loads the page again. HTMX would restore it from a copy in `localStorage`, past the guard.
 * - Nothing is evaluated from an attribute, and requests stay on this origin.
 */
export function swapScriptsPart(): string {
  return `
    var pageScript=document.currentScript;
    if(window.htmx){
      var config=window.htmx.config;
      config.allowEval=false;
      config.selfRequestsOnly=true;
      config.historyCacheSize=0;
      config.refreshOnHistoryMiss=true;
      config.inlineScriptNonce=pageScript ? pageScript.nonce : '';
    }
    function guardScripts(html,xhr){
      var policy=xhr&&xhr.getResponseHeader ? xhr.getResponseHeader('content-security-policy') : '';
      var nonce=/'nonce-([^']+)'/.exec(policy||'');
      var own=nonce ? '<script nonce="'+nonce[1]+'"' : null;
      return html.replace(/<script(?=[\\s\\/>])/gi,function(tag,at){
        return own&&html.slice(at,at+own.length)===own ? tag : '<script type="text/plain"';
      });
    }
    // hono/css opens a fragment that has no style sheet of its own with a script that appends its
    // rules. That script has no nonce: take the rules out of it (they are one JSON string).
    var CSS_OPEN="<script>document.querySelector('#storyshelf-css').textContent+=";
    var CSS_CLOSE='<'+'/script>';
    function takeFragmentCss(detail){
      var html=detail.serverResponse, rules='';
      while(html.indexOf(CSS_OPEN)===0){
        var end=html.indexOf(CSS_CLOSE);
        if(end<0) break;
        try{ rules+=JSON.parse(html.slice(CSS_OPEN.length,end)); }catch(_){ break; }
        html=html.slice(end+CSS_CLOSE.length);
      }
      detail.serverResponse=html;
      return rules;
    }`;
}
