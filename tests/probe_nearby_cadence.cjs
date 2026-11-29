const fs = require('node:fs');
const vm = require('node:vm');
const baseline = process.argv[2];
if (!baseline) throw new Error('Pass the baseline src/72_lan.js path.');
const runs = [['baseline', baseline], ['candidate', 'src/72_lan.js']];
for (const fps of [30, 60, 75, 120]) {
  for (const [label, file] of runs) {
    const mode = {lanDuel:true,timeLeft:600};
    const ctx = vm.createContext({
      player:{dead:false, health:100,kills:0, pos:{x:0,y:1.7,z:0}},
      getActiveMode:() => mode, CORE:{lanDuelResult:() => null}
    });
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx);
    const result = vm.runInContext(`
      LAN.role='host'; LAN.connected=true; LAN.nextSend=0; LAN.channel={}; LAN.deadline=600000;
      const gaps=[]; let last=0, now=0, sent=0;
      lanSend = () => { if (sent++) gaps.push(Math.round((now-last)*1000)/1000); last=now; return true; };
      for (let n=1; n<=10*${fps}; n++) {
        const prev=now; now=n*(1000/${fps});
        ${label === 'baseline' ? 'lanFrame((now-prev)/1000)' : 'lanNearbyFrame(now, now-prev)'};
      }
      JSON.stringify({sent,minGapMs:Math.min(...gaps),maxGapMs:Math.max(...gaps)});
    `, ctx);
    console.log(fps,label,result);
  }
}
