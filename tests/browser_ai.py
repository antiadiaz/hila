"""Browser integration smoke test with mock Firebase and Prompt API.
Run a local server from repo root: python -m http.server 8765
Then: python tests/browser_ai.py (requires playwright and Chromium).
No live account, real AI, or external traffic is used.
"""
import json
import os
from playwright.sync_api import sync_playwright, expect

APP = 'http://127.0.0.1:8765/index.html'
FIREBASE = {
    'firebase-app.js': 'export const initializeApp=()=>({});',
    'firebase-auth.js': """
export const getAuth=()=>({});export const GoogleAuthProvider=class {};
export const signInWithPopup=()=>Promise.resolve();export const signOut=()=>Promise.resolve();
export const onAuthStateChanged=(a,cb)=>queueMicrotask(()=>cb({uid:'test-user'}));
""",
    'firebase-firestore.js': """
const sample={name:'Mi tablero',cards:[
{id:'a',title:'Paleta',text:'Colores accesibles',x:10,y:15,color:'#f4df9c'},
{id:'b',title:'Contraste',text:'Diseño accesible',x:350,y:60,color:'#b4e6d1'},
{id:'c',title:'Tipografía',text:'Legibilidad',x:700,y:50,color:'#f0bce5'}],edges:[]};
export const getFirestore=()=>({});export const collection=(...x)=>x;
export const doc=(...x)=>x;export const deleteDoc=()=>Promise.resolve();
export const setDoc=(ref,data)=>{window.savedBoard=structuredClone(data);return Promise.resolve()};
export const onSnapshot=(ref,cb)=>{window.changeBoard=(data)=>cb({docs:[{id:'sample',data:()=>data}],metadata:{hasPendingWrites:false}});queueMicrotask(()=>window.changeBoard(sample));return()=>{}};
""",
}
MOCK = """
window.modelCreates = 0;
window.modelPrompts = 0;
window.modelDestroyed = 0;
window.LanguageModel = {
  availability: async (options) => {window.availabilityOptions=options;return MOCK_STATE;},
  create: async (options) => {
    window.modelCreates++;
    window.createOptions=options;
    const tracker=new EventTarget();
    options.monitor(tracker);
    const e=new Event('downloadprogress');Object.defineProperty(e,'loaded',{value:.5});tracker.dispatchEvent(e);
    await new Promise(r=>setTimeout(r,200));
    return {
      async prompt(text,options) {
        window.modelPrompts++;
        window.promptText=text;
        await new Promise(r=>setTimeout(r,window.promptDelay||70));
        return window.customResponse||JSON.stringify({connections:[
            {a:1,b:2,reason:'Ambas tratan de accesibilidad.'},
            {a:2,b:1,reason:'Duplicada'},{a:1,b:88,reason:'Inválida'}],
          groups:[{name:'Diseño accesible',cards:[1,2,3]}]});
      },
      destroy(){window.modelDestroyed++;}
    };
  }
};
"""

def prepare(browser, state=None, mobile=False):
    context=browser.new_context(viewport={'width':1100,'height':750},
                                user_agent='Mozilla/5.0 (Linux; Android 15) Chrome/150 Mobile' if mobile else None,
                                service_workers='block')
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    def route(r):
        if r.request.url.startswith('https://www.gstatic.com/firebasejs/'):
            filename=r.request.url.rsplit('/',1)[1]
            r.fulfill(status=200,content_type='application/javascript',body=FIREBASE.get(filename,''),
                      headers={'Access-Control-Allow-Origin':'*'})
        elif r.request.url.startswith('http://127.0.0.1:8765/'):
            r.continue_()
        else: r.abort()
    page.route('**/*',route)
    page.add_init_script("localStorage.setItem('hila-tour-test-user','1');")
    if state is not None: page.add_init_script(MOCK.replace('MOCK_STATE',json.dumps(state)))
    else: page.add_init_script('Object.defineProperty(window,"LanguageModel",{value:undefined,configurable:true});')
    page.goto(APP)
    expect(page.locator('article')).to_have_count(3)
    return context,page,errors

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),headless=True,args=['--no-sandbox'])
    for state,mobile in [(None,False),('unavailable',False),('available',True)]:
        c,page,errors=prepare(browser,state,mobile)
        expect(page.locator('#aiToggle')).to_be_hidden()
        page.wait_for_timeout(150)
        expect(page.locator('#aiToggle')).to_be_hidden()
        assert not errors,errors
        c.close()
    c,page,errors=prepare(browser,'downloadable')
    expect(page.locator('#aiToggle')).to_be_visible()
    page.locator('#aiToggle').click()
    expect(page.locator('#aiDialog')).to_be_visible()
    expect(page.locator('#aiRun')).to_be_disabled()
    assert page.evaluate('window.modelCreates')==0
    page.locator('#aiConsent').check()
    page.locator('#aiRun').click()
    expect(page.locator('#aiProgress')).to_be_visible()
    expect(page.locator('#aiResults')).to_contain_text('Diseño accesible')
    expect(page.locator('#aiResults button')).to_have_count(1)
    assert page.evaluate('window.modelPrompts')==1
    assert page.evaluate('window.savedBoard') is None
    assert 'test-user' not in page.evaluate('window.promptText')
    assert page.evaluate('JSON.stringify(window.availabilityOptions.expectedInputs)===JSON.stringify(window.createOptions.expectedInputs)')
    expect(page.locator('#aiCount')).to_contain_text('1')
    page.locator('#aiResults button').click()
    expect(page.locator('#aiResults button')).to_be_disabled()
    assert page.evaluate('window.savedBoard.edges.length')==1
    assert page.evaluate('window.savedBoard.edges[0].a')=='a'
    page.locator('#aiClose').click()
    expect(page.locator('#aiDialog')).to_be_hidden()
    assert page.evaluate('window.modelDestroyed')>=1
    page.locator('#aiToggle').click()
    expect(page.locator('#aiConsent')).not_to_be_checked()
    page.locator('#aiConsent').check()
    page.evaluate('window.promptDelay=3000')
    page.locator('#aiRun').click()
    page.locator('#aiCancel').click()
    expect(page.locator('#aiStatus')).to_contain_text('cancelado')
    expect(page.locator('#aiResults button')).to_have_count(0)
    page.wait_for_timeout(400)
    # After an invalid response, a message appears, and the previous board edge is unchanged.
    page.evaluate("window.promptDelay=40;window.customResponse='malformed'")
    page.locator('#aiRun').click()
    expect(page.locator('#aiStatus')).to_contain_text('no pudo completar')
    assert page.evaluate('window.savedBoard.edges.length')==1
    page.wait_for_timeout(250)
    expect(page.locator('#aiStatus')).to_contain_text('no pudo completar')
    page.evaluate("window.customResponse=null")
    page.locator('#aiRun').click()
    expect(page.locator('#aiResults')).to_contain_text('Grupos temáticos')
    # A remote change invalidates the plan (can't apply a suggestion to changed card contents).
    page.evaluate("""() => {let b=structuredClone(window.savedBoard);b.cards[0].text='Otro contenido';window.changeBoard(b)}""")
    expect(page.locator('#aiStatus')).to_contain_text('tablero cambió')
    expect(page.locator('#aiResults button')).to_have_count(0)
    assert not errors,errors
    c.close()
    browser.close()
    print('Browser smoke tests passed: hidden states, download, consent, suggestions, save, cancel, malformed output, remote changes.')
