(function (global) {
  const stage = xp => xp < 200 ? 'baby' : xp < 500 ? 'young' : 'grown';
  const colors = {cream:'#e9c49a',rose:'#dfb8ab',sage:'#c3c8a4'};
  function stagesFor(p) {
    if(Array.isArray(p.stages)&&p.stages.length)return p.stages;
    return [['幼年',0,'baby'],['少年',200,'young'],['成年',500,'grown']].map(([name,start,shape])=>({name,start,shape,kind:p.kind||'cat',color:colors[p.color]||colors.cream,accessory:'default'}));
  }
  function currentStage(p) {
    const stages=stagesFor(p);let index=0;for(let i=1;i<stages.length;i++)if(p.xp>=stages[i].start)index=i;
    return {current:stages[index],next:stages[index+1],index};
  }
  const clamp = n => Math.max(20, Math.min(100, Math.round(n)));
  function project(p, now = Date.now()) {
    const hours = Math.max(0, (now - p.updatedAt) / 3600000);
    const sleepHours = Math.max(0, (Math.min(now, p.sleepingUntil) - p.updatedAt) / 3600000);
    return {...p, fullness: clamp(p.fullness - hours * 1.6), happiness: clamp(p.happiness - hours * .9), energy: clamp(p.energy - hours * .6 + sleepHours * 60)};
  }
  function motion(p, now = Date.now()) {
    if (p.sleepingUntil > now) return 'sleep';
    const last = p.careLog?.[0];
    if (last && now >= last.at && now - last.at < 5500 && ['feed', 'play', 'pet', 'duet'].includes(last.action)) return last.action;
    return p.energy < 45 ? 'tired' : p.fullness < 45 ? 'hungry' : p.happiness < 45 ? 'lonely' : 'idle';
  }
  const escape = text => String(text || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Stages share a ground line, so growth changes the silhouette without moving the feet.
  const figures = {
    baby:  {head:127, width:58, height:46, body:42, radius:30, foot:28, eye:6.8},
    young: {head:111, width:55, height:43, body:47, radius:39, foot:33, eye:6.2},
    grown: {head:98,  width:51, height:41, body:52, radius:48, foot:38, eye:5.7},
  };
  const outline='#68463d', milk='#fff3db', blush='#ef938b';
  const mirror = markup => markup+'<g transform="scale(-1 1)">'+markup+'</g>';

  function ears(age,rabbit,fur,ink) {
    if (rabbit) {
      // The baby's soft left ear folds over. As it grows, both ears stand taller.
      const bent = age==='baby' ? `<g transform="translate(-18 -24) rotate(-30)">
        <path fill="${fur}" d="M-18 5C-31-9-18-44 1-43C21-42 15-8 7 6Z"/>
        <path fill="#f8b3a8" stroke="none" d="M-11-1Q-16-33 3-36Q12-29 1 1Z"/>
        <path fill="${milk}" d="M-18-13C-21-34-3-49 5-42Q-12-38-6-21Q-6-11-18-13Z"/>
      </g>` : '';
      const long = age==='grown'?68:age==='young'?55:45;
      const ear = `<path fill="${fur}" d="M-14 6C-19-22-15 -${long} 0 -${long} C17 -${long} 18-21 11 7Z"/>
        <path fill="#f4a79c" stroke="none" d="M-6 4Q-11 -${long-10} 0 -${long-10}Q11 -${long-10} 4 3Z"/>
        <path stroke="#fff2d6" stroke-opacity=".7" fill="none" stroke-width="2.4" d="M-9 -${long-22}q1-6 5-10"/>`;
      return (bent||`<g transform="translate(-21 -23) rotate(-10)">${ear}</g>`)+
        `<g transform="translate(21 -23) rotate(${age==='grown'?16:23})">${ear}</g>`;
    }
    const peak = age==='baby'?53:age==='young'?62:68;
    const outer = age==='grown'?44:51;
    return mirror(`<path fill="${fur}" d="M15 -32Q${outer-4} -${peak+10} ${outer} -${peak-2}Q${outer+6} -32 ${outer-4} -13Z"/>
      <path fill="#f9b6a3" stroke="none" d="M26 -32L${outer-6} -${peak-9}Q${outer} -30 ${outer-9} -23Z"/>
      <path d="M${outer-9} -22l2-10m-6 7-1-5" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>`);
  }

  function outfit(type,{head,height,body}) {
    const clothes = {
      sweater:'<title>莓果毛衣</title><path fill="#c45063" d="M-31 -11Q-56 10-39 42Q0 53 39 42Q56 10 31 -11Z"/><path fill="none" stroke="#ffd2bc" stroke-width="5" d="M-42 22l8 6 8-6 8 6 8-6 10 6 10-6 8 6 8-6 8 6 8-6M-36 38Q0 46 36 38"/>',
      sailor:'<title>海风水手服</title><path fill="#fffcdf" d="M-29 -11Q-54 4-37 42Q0 49 37 42Q54 4 29 -11Z"/><path fill="#386088" d="M-36 -7L0 26 36 -7Z"/><path fill="#eb825e" d="M0 10L-10 35 0 31 10 35Z"/><circle fill="#ffd67a" cy="12" r="6"/>',
      cape:'<title>星夜披风</title><path fill="#635682" d="M-33 -13Q-38 6-54 41Q-20 50 0 14Q20 50 54 41Q38 6 33 -13Z"/><path fill="#ffe183" d="M0-4L4 5 15 6 7 13 10 22 0 17-10 22-7 13-15 6-4 5Z"/>',
    };
    if (!Object.hasOwn(clothes,type)) return '';
    const y=head+height-2;
    return '<g class="pet-outfit" transform="translate(0 '+y+') scale('+body/47+' '+(201-y)/48+')" stroke-width="2">'+clothes[type]+'</g>';
  }

  function collar(type,age) {
    if(['sweater','sailor','cape'].includes(type))return '';
    if(type==='none')return '';
    if(type==='bow')return `
      <path fill="#c1576c" d="M0 2l-8 15-3-4-6 1 8-14ZM0 2l8 15 3-4 6 1-8-14Z"/>
      <path fill="#ef8891" d="M0 0Q-23-19-22-1T0 2Q23 19 22 1T0 0Z"/>
      <path d="M-14-1l8 2m12 0 8 1" fill="none" stroke="#bd4c67"/>
      <circle fill="#ffcfbb" r="5"/>`;
    const ribbon = '<path stroke="#814d41" stroke-width="8" fill="none" d="M-27-8Q0 4 27-8"/><path stroke="#da735f" stroke-width="5" fill="none" d="M-27-8Q0 4 27-8"/>';
    if(type==='star')return ribbon+`<path d="M0-5l4 7 9 1-6 7 2 9-9-5-9 5 2-9-6-7 9-1Z" fill="#ffda70"><title>★ 小星星</title></path>
      <path stroke="#fff8ce" d="M-5 6l3-1"/>`;
    if(age==='baby')return `<path d="M-22-8Q0 1 22-8C19 25-19 25-22-8Z" fill="#efa592"/>
      <path d="M0 10C-15 0-4-2 0 2C4-2 15 0 0 10Z" fill="#fff6da" stroke="none"/>`;
    if(age==='young')return `<path d="M-28-8Q-10-17 21-7L32-10 30 3 20-1 1 19Z" fill="#769b85"/>
      <path d="M-18-2L0 12 16-2" fill="none" stroke="#ebf3de" stroke-width="1.7" stroke-dasharray="2 4"/>`;
    return ribbon+`<circle cy="7" r="9" fill="#ffce6d"/><path stroke="#fff3b4" d="M-5 5l2-2"/>
      <circle cy="10" r="2.5" stroke="none" fill="${outline}"/><path d="M0 11v5"/>`;
  }

  function face(shape,rabbit,fur,ink,dark) {
    const {width:w,height:h,eye}=shape;
    const stripes = rabbit ? `<path d="M-7 -${h-1}q8-10 10-4l-2 5 9-4q3 3-2 7" fill="${fur}" stroke="${outline}" stroke-width="2.2"/>
       <path d="M-2 -${h-4}Q-8-22-14-15Q-5-10 0-11Q7-10 14-15Q4-23 3 -${h-4}Z" fill="${milk}" opacity=".8"/>`
      : `<path d="M-13 -${h-5}l3 9M0 -${h-4}v13M13 -${h-5}l-3 9" fill="none" stroke="${ink}" opacity=".48" stroke-width="5"/>`;
    const whiskers = rabbit ? '' : mirror(`<path fill="none" stroke="${ink}" stroke-width="1.8" d="M43 13l19-3m-19 9 16 4"/>
      <path fill="none" stroke="${outline}" stroke-width="1.8" d="M${w-1} 11l${63-w}-1M${w-4} 21l${63-w} 3"/>`);
    const eyes = mirror(`<ellipse cx="22" cy="4" rx="${eye}" ry="${eye+2}" fill="#462c2a" stroke="${milk}" stroke-width="${dark?1.8:.6}"/>
      <path d="M19 8q3 4 6 0" stroke="#a96843" stroke-width="2" fill="none"/>
      <circle cx="20" cy="1" r="2.5" fill="#fffcf5"/><circle cx="25" cy="6" r="1.2" fill="#ffd99c"/>`);
    return `<path d="M0 -${h} C${w*.7} -${h} ${w} -22 ${w} 5C${w+4} 32 ${w*.57} ${h} 0 ${h}C-${w*.57} ${h} -${w+4} 32 -${w} 5C-${w} -22 -${w*.7} -${h} 0 -${h}Z" fill="${fur}" stroke="${outline}" stroke-width="3"/>
      <path d="M-${w-2} 12Q-${w-2} ${h-2} 0 ${h-2}Q${w-3} ${h-2} ${w-2} 10Q${w*.78} 36 0 ${h-8}Q-${w*.75} 36 -${w-2} 12Z" fill="#8f483b" opacity=".12"/>
      ${stripes}
      <path d="M-${w-10} -10q3-9 11-13m5-3 4-2" fill="none" stroke="#fff8db" stroke-opacity=".55" stroke-width="3"/>
      ${mirror(`<ellipse cx="36" cy="15" rx="9" ry="5" fill="${blush}" opacity=".84"/>
        <path stroke="#ffe6cb" d="M33 16l1-2m3 2 1-2" stroke-width="1.5"/>`)}
      <g class="pet-eyes">${eyes}</g>
      <path class="sleep-eyes" d="M14 3q8 8 16 0M-14 3q-8 8-16 0" fill="none" stroke="${ink}" stroke-width="3"/>
      ${whiskers}
      <path fill="${milk}" d="M0 6C26 5 28 29 9 29H-9C-28 29-26 5 0 6Z"/>
      <path d="M-5 11Q0 7 5 11Q0 20-5 11Z" fill="#d8766f" stroke="${outline}" stroke-width="1.6"/>
      <path class="pet-mouth" d="M0 15v2q-6 8-10 1M0 17q6 8 10 1" fill="none" stroke="${outline}" stroke-width="2.3"/>
      <g class="pet-effect effect-lonely" fill="none" stroke-width="2.3">
        <path d="M-6 23q6-6 12 0" stroke="${outline}"/>
        <path d="M-30-11q6 0 10-4M30-11q-6 0-10-4" stroke="${ink}"/>
        <path d="M30 11c-8 12 9 12 0 0Z" fill="#a6dcf4" stroke="#5184a3" stroke-width="1.3"/>
      </g>
      <ellipse class="pet-effect effect-hungry" cy="21" rx="4" ry="3.5" fill="#df8583" stroke="${outline}" stroke-width="2"/>`;
  }
  function art(p) {
    const choice=currentStage(p).current;
    const age=typeof choice.shape==='string'&&Object.hasOwn(figures,choice.shape)?choice.shape:'baby';
    const rabbit=choice.kind==='bunny',shape=figures[age];
    const {head,body,radius,foot,height}=shape;
    const fur=typeof choice.color==='string'&&/^#[0-9a-f]{6}$/i.test(choice.color)?choice.color:colors.cream;
    const rgb=[1,3,5].map(i=>parseInt(fur.slice(i,i+2),16));
    const dark=rgb[0]*.299+rgb[1]*.587+rgb[2]*.114<132;
    const ink=dark?milk:outline;
    const tail=rabbit
      ? `<circle class="pet-tail" cx="${body+4}" cy="180" r="${age==='baby'?10:15}" fill="${milk}"/>`
      : `<g transform="translate(${body-7} 187)"><g class="pet-tail">
          <path fill="${fur}" d="M-7-9Q19-3 23-27C25-51 51-49 45-22Q40 15-6 10Z"/>
          <path d="M24-26Q31-21 43-23M21-17Q27-10 37-10" stroke="${ink}" stroke-width="4" stroke-opacity=".45" fill="none"/>
        </g></g>`;
    const socks=mirror(`<path fill="none" d="M17 ${204-radius*.66}q1 15 7 20" stroke="${ink}" stroke-opacity=".45" stroke-width="2"/>
      <ellipse cx="${foot}" cy="205" rx="${rabbit?17:15}" ry="10" fill="${milk}"/>
      <path d="M${foot-6} 214q-1-3 1-5m5 6q-1-4 1-6" stroke-width="1.6" stroke-opacity=".65"/>`);
    // Keep the motion classes on their own groups. Body movement and SVG placement use different origins.
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 230" role="img" aria-label="${escape(p.name)}，${escape(choice.name)}${rabbit?'小兔':'小猫'}" data-growth="${age}" data-kind="${rabbit?'bunny':'cat'}" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="120" cy="213" rx="${body+17}" ry="8" fill="#8f5442" opacity=".17"/>
      <g class="pet-body"><g transform="translate(120 0)">
        <g stroke="${outline}" stroke-width="2.8">
          ${tail}
          <ellipse cy="${209-radius}" rx="${body}" ry="${radius}" fill="${fur}"/>
          <ellipse cy="${209-radius*.72}" rx="${body*.54}" ry="${radius*.68}" fill="${milk}" stroke="none"/>
          ${outfit(choice.accessory,shape)}
          ${socks}
          <g transform="translate(0 ${head+height+1})">${collar(choice.accessory,age)}</g>
          <g transform="translate(0 ${head})">${ears(age,rabbit,fur,ink)}</g>
        </g>
        <g transform="translate(0 ${head})">${face(shape,rabbit,fur,ink,dark)}</g>
      </g></g>
      <g class="pet-effect effect-sleep" aria-hidden="true" stroke="#775f8a" fill="none" stroke-width="3.5">
        <path d="M182 85h10l-10 12h10M197 57h14l-14 17h15"/>
      </g>
      <g class="pet-effect effect-hungry" aria-hidden="true" stroke="${outline}" stroke-width="2">
        <path d="M188 80q-14-1-14-14q0-16 24-16q25 0 25 16q0 15-23 15Z" fill="#fffaf2"/>
        <circle cx="180" cy="86" r="3" fill="#fffaf2"/>
        <path d="M186 65h26q-3 10-8 10h-10q-5 0-8-10Z" fill="#da896c"/>
        <path d="M193 61q-3-2 0-4m6 4q-3-2 0-4m6 4q-3-2 0-4" fill="none" stroke="#a96657"/>
      </g>
      <g class="pet-effect effect-feed" aria-hidden="true" stroke="${outline}" stroke-width="2">
        <path d="M94 203q3-11 12-6q4-9 13-2q6-8 13 1q8-5 12 7" fill="#bb7652"/>
        <path d="M91 202h58q-2 19-14 19h-30q-12 0-14-19Z" fill="#da896c"/>
        <path d="M96 207h48" stroke="#f6bd8d"/><path d="M120 217c-10-6-3-10 0-6c3-4 10 0 0 6Z" stroke="none" fill="${milk}"/>
      </g>
      <g class="pet-effect effect-play" aria-hidden="true">
        <circle cx="192" cy="198" r="15" fill="#d96770" stroke="${outline}" stroke-width="2"/>
        <path d="M179 193q16-1 23 15m-19 1q18-4 18-20" fill="none" stroke="${milk}" stroke-width="3"/>
        <circle cx="186" cy="188" r="2" fill="#fff7dd"/>
      </g>
      <g class="pet-effect effect-pet" aria-hidden="true" fill="#d65e6e">
        <path d="M188 89c-29-18-6-32 0-19c7-13 26 1 0 19Z"/>
        <path d="M205 64v-12m-6 6h12" stroke="#b47c33" stroke-width="2.6"/>
      </g>
    </svg>`;
  }
  global.LittleDaysPetView = {stage, stagesFor, currentStage, project, motion, art};
})(typeof window === 'undefined' ? globalThis : window);
