import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const view=vm.createContext({});
vm.runInContext(await readFile('public/pet-view.js','utf8'),view);
const source=await readFile('public/pet-studio.js','utf8');

function picture(stage) {
  return view.LittleDaysPetView.art({name:'小橘',xp:0,stages:[{start:0,name:'相遇',color:'#ebcc98',...stage}]});
}

test('both species retain distinct silhouettes, accessories, and motion hooks in every stage',()=>{
  const silhouettes=new Set();
  for(const kind of ['cat','bunny'])for(const shape of ['baby','young','grown']){
    const looks=['none','bow','star','default'].map(accessory=>picture({kind,shape,accessory}));
    assert.equal(new Set(looks).size,4);
    silhouettes.add(looks[0].slice(looks[0].indexOf('<ellipse')));
    for(const art of looks){
      assert.ok(art.includes('data-kind="'+kind+'"'));
      assert.match(art,/fill="#ebcc98"/);
      for(const hook of ['pet-tail','pet-body','pet-eyes','sleep-eyes','pet-mouth','effect-sleep','effect-hungry','effect-lonely','effect-play','effect-feed','effect-pet']){
        assert.ok(art.includes(hook),hook);
      }
      assert.doesNotMatch(art,/NaN|undefined/);
    }
  }
  assert.equal(silhouettes.size,6);
});

test('eyes remain visible on dark fur, and only valid stage data can enter SVG attributes',()=>{
  const light=picture({color:'#ffffff'}),dark=picture({color:'#121212'});
  const eyes=art=>art.match(/class="sleep-eyes"[^>]+stroke="([^"]+)"/)[1];
  assert.notEqual(eyes(light),eyes(dark));
  const malformed=picture({name:'"><image href="x">',shape:'__proto__',kind:'<test>',color:'" onload="x'});
  assert.match(malformed,/&lt;image/);
  assert.match(malformed,/data-growth="baby"/);
  assert.doesNotMatch(malformed,/<image|<test>|onload=|NaN|undefined/);
});

// Minimal form nodes for the studio. Existing editor callbacks update list.children first.
function element() {
  const selectors=new Map();
  return {
    children:[],dataset:{},style:{setProperty(name,value){this[name]=value}},classList:new Set(),
    setCustomValidity(message){this.message=message},
    addEventListener(event,handler){this[event]=handler},
    append(...items){this.children.push(...items)},
    before(node){this.previous=node},
    replaceChildren(...items){this.children=items},
    get lastElementChild(){return this.children.at(-1)},
    setAttribute(name,value){this[name]=value},
    contains(node){return this.children.includes(node)},
    focus(){this.focused=true},
    click(){this.onclick()},
    querySelector(name){
      if(!selectors.has(name))selectors.set(name,element());
      return selectors.get(name);
    },
  };
}
const field=(row,name)=>row.querySelector('[name="'+name+'"]');
const preview=row=>row.querySelector('.pet-stage-preview');
const details=row=>preview(row).previous.children[1];
const palette=row=>row.querySelector('[data-remove-stage]').previous;
const motion=row=>details(row).lastElementChild.lastElementChild;

function fixture(){
  const active=element(),list=element();
  const add=(name,start)=>{
    const row=element();
    field(row,'stageName').value=name;
    field(row,'stageStart').value=String(start);
    field(row,'stageColor').value='#e9c49a';
    field(row,'stageColor').dispatchEvent=event=>{assert.ok(event.bubbles);active[event.type]()};
    list.append(row);
  };
  add('初见',0);add('少年',200);add('成年',500);
  const context=vm.createContext({document:{createElement:element},Event,setTimeout});
  vm.runInContext(source,context);
  context.LittleDaysStudio.attach(list,active,230);
  return {active,list,steps:list.previous,add};
}

test('studio opens at the pet’s current stage and keeps preview-only actions out of the submitted fields',()=>{
  const {active,list,steps}=fixture();
  const [first,second,last]=list.children;
  assert.deepEqual(list.children.map(row=>row.hidden),[true,false,true]);
  assert.equal(details(second).children[0].textContent,'当前阶段');
  const action=motion(second);
  assert.equal(action.name,undefined);
  assert.equal(action.children.length,9);
  action.value='sleep';action.onchange();
  steps.keydown({key:'ArrowRight',target:steps.children[1],preventDefault(){}});
  assert.equal(steps.lastElementChild.focused,true);
  assert.equal(preview(last).dataset.state,'sleep');
  assert.equal(details(last).children[0].textContent,'还差 270 点');
  assert.equal(field(first,'stageName').value,'初见');
  const choice=palette(last).lastElementChild;
  choice.click();
  assert.equal(choice.type,'button');
  assert.equal(choice['aria-pressed'],'true');
  assert.equal(field(last,'stageColor').value,choice.style['--swatch']);
  assert.equal(field(second,'stageColor').value,'#e9c49a');
  field(last,'stageName').value='<img>';
  active.input();
  assert.equal(steps.lastElementChild.lastElementChild.textContent,'<img>');
});

test('adding and removing rows keeps navigation aligned between two and five stages',()=>{
  const {active,list,add,steps}=fixture();
  for(const start of [700,900]){
    add('新阶段',start);
    active.querySelector('#add-pet-stage').click();
    assert.equal(steps.children.length,list.children.length);
    assert.equal(steps.lastElementChild['aria-pressed'],'true');
    assert.equal(list.lastElementChild.hidden,false);
  }
  for(let i=4;i>=2;i--){
    list.children.pop();
    list.click({target:{closest:()=>true}});
    assert.equal(steps.children.length,i);
    assert.equal(list.lastElementChild.hidden,false);
    assert.equal(steps.lastElementChild['aria-controls'],list.lastElementChild.id);
  }
});

test('native validation exposes the first invalid hidden stage even if another stage also fails',()=>{
  const {active,list}=fixture();
  const [first,second,last]=list.children;
  field(first,'stageName').value='  ';
  field(last,'stageStart').value='100';
  active.change();
  assert.equal(details(second).children[0].textContent,'请检查成长值');
  assert.equal(field(first,'stageName').message,'请填写阶段名称。');
  active.invalid({target:{closest:()=>first}});
  let prevented=false;
  active.invalid({target:{closest:()=>last},preventDefault(){prevented=true}});
  assert.equal(prevented,true);
  assert.deepEqual(list.children.map(row=>row.hidden),[false,true,true]);
});
