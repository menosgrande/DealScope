/* minigame.js — DealScope 4人トーナメント mini game
 * Calculatorとは分離。共有するのは engine.js の役評価のみ。
 * CPUはGTO solverではなく、TAG/LAG/TP/LPの傾向を確率パラメータ化したゲームAI。
 */
(function(){
'use strict';
var E=window.PokerEq, R=E.RANKS, S=E.SUITS, Rules=window.DealMiniGameRules;
var TYPES={
 tag:{name:'冷静なプロ',short:'TAG',vpip:0.20,raise:0.62,call:0.22,bluff:0.08,pressure:0.55,post:0.72},
 lag:{name:'攻める狂犬',short:'LAG',vpip:0.42,raise:0.70,call:0.18,bluff:0.25,pressure:0.78,post:0.82},
 tp:{name:'慎重派',short:'TP',vpip:0.14,raise:0.30,call:0.48,bluff:0.03,pressure:0.25,post:0.42},
 lp:{name:'お人よし',short:'LP',vpip:0.43,raise:0.22,call:0.64,bluff:0.12,pressure:0.35,post:0.50}
};
var NAMES=['あなた','攻める狂犬','慎重派','お人よし'];
var TYPE_TONES={tag:'堅実',lag:'攻める',tp:'慎重',lp:'コール多め'};
var COLORS=['#d8b252','#6f8bd8','#d17a70','#72aa8b'];
var sessionStartStack=20000;
var A={players:[],deck:[],board:[],dealer:3,handNo:0,blinds:[100,200],street:'preflop',currentBet:0,lastRaise:200,actor:0,acted:[],roundBet:[],pot:0,history:[],message:'',awaiting:false,finished:false,handOver:false,awards:[],raiseLocked:[false,false,false,false],epoch:0,pending:false,knownScenarioEV:false,basePot:0,showdownRevealed:false};
function cardToken(c){return c==null||c<0?'xx':R[c>>2]+'shdc'[c&3]}
function trimTokens(cards){var tokens=cards.map(cardToken);while(tokens.length&&tokens[tokens.length-1]==='xx')tokens.pop();return tokens.join('')}
function calculatorUrl(){
 var p=A.players[0],board=A.board||[];
 if(!p||!p.hand||p.hand.length!==2||p.hand.some(function(c){return c==null||c<0}))return '../index.html';
 var revealed=A.handOver&&board.length===5
  ? A.players.filter(function(q){return !q.out&&!q.fold&&q.showdownScore>0&&q.hand&&q.hand.length===2&&q.hand.every(function(c){return c!=null&&c>=0})})
  : [];
 var hands=revealed.length>=2
  ? revealed.map(function(q){return trimTokens(q.hand)}).join('-')
  : trimTokens(p.hand)+'-??-??-??';
 var segments=[
  trimTokens([0,1,2].map(function(i){return board[i]==null?-1:board[i]})),
  trimTokens([board[3]==null?-1:board[3]]),
  trimTokens([board[4]==null?-1:board[4]])
 ];
 while(segments.length&&!segments[segments.length-1])segments.pop();
 return '../index.html#'+hands+(segments.length?'/'+segments.join('/'):'')
}
function hasShowdownHands(){
 return A.handOver&&A.board.length===5&&A.players.filter(function(p){
  return !p.out&&!p.fold&&p.showdownScore>0&&p.hand&&p.hand.length===2&&p.hand.every(function(c){return c!=null&&c>=0})
 }).length>=2
}
function equityHandText(p){
 if(p.showdownScore)return handDetail(p.showdownScore);
 if(A.board.length>=3&&p.hand.length===2)return handDetail(E.evaluate(A.board.concat(p.hand)));
 return 'プレフロップ（役未確定）'
}
function handAnalysisLines(p){
 var hand=p.hand||[],board=A.board||[];
 if(board.length<3){
  var traits=[];
  if(hand.length===2){
   var a=rank(hand[0]),b=rank(hand[1]),hi=Math.max(a,b),lo=Math.min(a,b);
   traits.push(window.DealMiniGameEV?window.DealMiniGameEV.handLabel(hand):rankLabel(hi)+'ハイ');
   if(a!==b&&hi-lo===1)traits.push('コネクター');
   else if(a!==b&&hi-lo===2)traits.push('ワンギャップ');
  }
  return [{label:'スタートハンド',value:traits.join(' ・ ')||'—'},{label:'ボード',value:'フロップ待ち'}]
 }
 var known=hand.concat(board),rankCount={},suitCount=[0,0,0,0],boardRankCount={},boardSuitCount=[0,0,0,0];
 known.forEach(function(c){rankCount[rank(c)]=(rankCount[rank(c)]||0)+1;suitCount[c&3]++});
 board.forEach(function(c){boardRankCount[rank(c)]=(boardRankCount[rank(c)]||0)+1;boardSuitCount[c&3]++});
 var draw=[];
 if(board.length<5){
  var flushSuit=-1;
  for(var s=0;s<4;s++)if(suitCount[s]>=4){flushSuit=s;break}
  if(flushSuit>=0)draw.push('フラッシュ '+(13-suitCount[flushSuit])+'アウト');
  var present=Object.create(null);
  known.forEach(function(c){present[rank(c)]=true});
  var patterns=[];
  for(var base=0;base<=8;base++)patterns.push([base,base+1,base+2,base+3,base+4]);
  patterns.push([12,0,1,2,3]);
  var missing=Object.create(null),edge=Object.create(null),inside=Object.create(null);
  patterns.forEach(function(seq){
   var miss=seq.filter(function(r){return !present[r]});
   if(miss.length===1){missing[miss[0]]=true;if(miss[0]===seq[0]||miss[0]===seq[4])edge[miss[0]]=true;else inside[miss[0]]=true}
  });
  var missRanks=Object.keys(missing).map(Number),outs=missRanks.reduce(function(n,r){return n+Math.max(0,4-(rankCount[r]||0))},0);
  if(missRanks.length){
   var edgeCount=Object.keys(edge).length;
   var kind=edgeCount>=2?'オープンエンド':inside[missRanks[0]]?'ガットショット':'ストレート候補';
   draw.push(kind+' '+outs+'アウト候補');
  }
  if(!draw.length)draw.push('目立ったドローなし');
 }else draw.push('リバー（追加カードなし）');
 var boardInfo=[];
 if(board.length===3)boardInfo.push('フロップ');
 else if(board.length===4)boardInfo.push('ターン');
 else boardInfo.push('リバー');
 if(Object.keys(boardRankCount).some(function(r){return boardRankCount[r]>=2}))boardInfo.push('ペアあり');
 var maxBoardSuit=Math.max.apply(null,boardSuitCount);
 if(maxBoardSuit>=3)boardInfo.push('同スート'+maxBoardSuit+'枚');
 return [{label:'現在の役',value:equityHandText(p)},{label:'ドロー',value:draw.join(' / ')},{label:'ボード',value:boardInfo.join(' ・ ')}]
}
function handAnalysisMarkup(p){
 return '<div class="handInfo"><div class="handInfoHeading">HAND DETAILS</div>'+handAnalysisLines(p).map(function(item){return '<div class="handInfoLine"><span>'+item.label+'</span><b>'+item.value+'</b></div>'}).join('')+'</div>'
}
function heroAnalysisMarkup(){
 var p=A.players[0],valid=p&&p.hand&&p.hand.length===2&&p.hand.every(function(c){return c!=null&&c>=0}),known=hasShowdownHands();
 var launch=known?'ショウダウンのハンドを指定して分析':'相手想定で勝率を分析';
 var note=known?'ショウダウンで公開されたハンドだけを指定します。フォールドした相手のカードは含めません。':'対戦中は相手のハンドを伏せ、ランダムハンドとして勝率を計算します。';
 return '<div class="analysisTitle"><span>YOUR PLAYER</span><b>ハンド分析</b></div>'+
  '<div class="analysisIntro">現在の手札と公開ボードを勝率計算ツールへ引き継ぎます。</div>'+
  (p?'<div class="heroDecisionCards"><b>あなたの手札</b>'+p.hand.map(card).join('')+'</div>':'')+
  (p?handAnalysisMarkup(p):'')+
  '<details id="actionEvDetails" class="actionEvDetails"'+(actionEVOpen?' open':'')+'><summary>アクションEV <span>簡易推定・参考値</span></summary><div id="actionEvPanel" class="actionEvPanel"></div></details>'+
  (valid?'<a class="analysisLaunch" id="openCalculator" href="'+calculatorUrl()+'" target="_blank" rel="noopener noreferrer"><span>'+launch+'</span><b aria-hidden="true">↗</b></a>':'<div class="analysisLaunch disabled">手札がそろうと分析できます</div>')+
  '<div class="analysisNote">'+note+' ゲーム画面を保ったまま、別の操作に戻れます。</div>'
}
var lastRenderedBoardCount=0;
var actionEVOpen=false,actionEVUserClosed=false,actionEVLastHand=-1;
var seed=(Date.now()^Math.floor(Math.random()*4294967295))>>>0;
function rnd(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296}
function $(id){return document.getElementById(id)}
function clamp(x,a,b){return Math.max(a,Math.min(b,x))}
function money(n){return Math.round(n).toLocaleString('ja-JP')}
function shuffle(a){for(var i=a.length-1;i>0;i--){var j=Math.floor(rnd()*(i+1)),t=a[i];a[i]=a[j];a[j]=t}return a}
function alive(){return A.players.filter(function(p){return !p.out})}
function active(){return Rules.active(A.players)}
function contenders(){return Rules.contenders(A.players)}
function nextSeat(i){return Rules.nextSeat(A.players,i)}
function nextActionSeat(i){return Rules.nextActionSeat(A.players,i)}
function cardName(c){return R[c>>2]+S[c&3]}
function scoreLabel(s){return ['ハイカード','ワンペア','ツーペア','スリーカード','ストレート','フラッシュ','フルハウス','フォーカード','ストレートフラッシュ'][s>>>20]||''}
function rankLabel(r){return R[r]||''}
function handDetail(s){var cat=s>>>20,a=(s>>>16)&15,b=(s>>>12)&15;switch(cat){case 8:return rankLabel(a)+'ハイ・ストレートフラッシュ';case 7:return rankLabel(a)+'のフォーカード';case 6:return rankLabel(a)+'のフルハウス（'+rankLabel(b)+'のペア）';case 5:return rankLabel(a)+'ハイ・フラッシュ';case 4:return rankLabel(a)+'ハイ・ストレート';case 3:return rankLabel(a)+'のスリーカード';case 2:return rankLabel(a)+'と'+rankLabel(b)+'のツーペア';case 1:return rankLabel(a)+'のワンペア';default:return rankLabel(a)+'ハイ'}}
function rank(c){return c>>2}
function preStrength(h){
 var a=rank(h[0]),b=rank(h[1]),hi=Math.max(a,b),lo=Math.min(a,b),pair=a===b,g=hi-lo,x;
 if(pair)x=0.55+hi*0.035; else{x=0.18+hi*0.035+lo*0.018+((h[0]&3)===(h[1]&3)?0.07:0);if(g===1)x+=0.06;if(g===2)x+=0.025;if(hi>=10&&lo>=8)x+=0.08;if(hi===12)x+=0.08}
 return clamp(x,0,1)
}
function texture(){
 var r=A.board.filter(function(c){return c>=0}),rs=r.map(rank),ss=r.map(function(c){return c&3}),u=Array.from(new Set(rs)),x=0;
 if(u.length<rs.length)x+=0.08;
 for(var s=0;s<4;s++)if(ss.filter(function(v){return v===s}).length>=3)x+=0.12;
 u.sort(function(a,b){return a-b});for(var i=0;i<u.length-1;i++)if(u[i+1]-u[i]<=2)x+=0.04;
 return clamp(x,0,0.35)
}
function equity(p,opponentCount){
 var b=A.board.filter(function(c){return c>=0});
 if(!b.length)return preStrength(p.hand);
 try{
  return E.monteCarloVsRandom(p.hand,b,480,{opponents:Math.max(1,opponentCount||1),seed:((A.handNo+1)*10007+p.seat*7919+(seed>>>0))>>>0}).equity[0]/100
 }catch(e){return 0.5}
}
function minRaise(){return A.currentBet===0?A.blinds[1]:A.currentBet+Math.max(A.blinds[1],A.lastRaise||A.blinds[1])}
function legalActions(p){
 var r={fold:false,check:false,call:false,bet:false,raise:false,allin:false,callAmount:0,minRaise:minRaise(),max:p?Math.max(0,Number(p.stack)||0)+(Number(A.roundBet[p.seat])||0):0};
 if(!p||p.out||p.fold||p.allin)return r;
 var canRespond=A.players.some(function(q){return q&&q.seat!==p.seat&&!q.out&&!q.fold&&!q.allin&&Number(q.stack)>0});
 r.callAmount=Math.max(0,A.currentBet-A.roundBet[p.seat]);
 r.check=r.callAmount===0;
 r.fold=r.callAmount>0;
 r.call=r.callAmount>0&&p.stack>0;
 // Aggressive actions are illegal when every opponent is already all-in or folded.
 // A short stack that cannot cover a call uses the Call button, labelled as all-in.
 // An all-in that exceeds the current bet is a raise, so the short-raise
 // lock applies to it too; an all-in call (stack cannot exceed the bet)
 // stays legal for a locked player.
 r.allin=p.stack>0&&canRespond&&(!A.raiseLocked[p.seat]||A.roundBet[p.seat]+p.stack<=A.currentBet);
 if(r.callAmount===0)r.bet=canRespond&&p.stack>0;
 else r.raise=canRespond&&!A.raiseLocked[p.seat]&&r.max>=r.minRaise;
 return r;
}
function amount(p,n){var max=p.stack+A.roundBet[p.seat];return Math.min(max,Math.max(0,Math.floor(n/A.blinds[1])*A.blinds[1]))}
function ai(p){
 var t=TYPES[p.type]||TYPES.tag;
 var liveOpponents=A.players.filter(function(q){return q.seat!==p.seat&&!q.out&&!q.fold});
 var canRespond=liveOpponents.some(function(q){return !q.allin&&q.stack>0});
 var call=Math.max(0,A.currentBet-A.roundBet[p.seat]);
 var stack=Math.max(0,Number(p.stack)||0);
 var totalStack=stack+(Number(A.roundBet[p.seat])||0);
 var bb=Math.max(1,A.blinds[1]||1);
 var pot=Math.max(0,A.pot);
 var callOdds=call>0?call/Math.max(1,pot+call):0;
 var effectiveStack=stack;
 liveOpponents.forEach(function(q){
  if(!q.allin&&q.stack>0)effectiveStack=Math.min(effectiveStack,Math.max(0,q.stack+(Number(A.roundBet[q.seat])||0)));
 });
 var effectiveBB=effectiveStack/bb;
 var pre=preStrength(p.hand);
 var preflop=A.street==='preflop';
 var eq=preflop?pre:equity(p,liveOpponents.length);
 var pos=p.position||'';
 var late=pos==='BTN'||pos==='CO';
 var blindPos=pos==='SB'||pos==='BB';
 var early=pos==='UTG';
 var positionAdjust=late?0.055:early?-0.045:blindPos?0.025:0;
 var noise=(rnd()-0.5)*(preflop?0.055:0.035);
 var strength=clamp(eq+positionAdjust+noise,0,1);
 var facedRaise=preflop&&A.currentBet>bb*1.5;
 var typeKey=p.type||'tag';
 var looseness=typeKey==='lp'?0.075:typeKey==='lag'?0.035:typeKey==='tp'?-0.055:0;
 var raiseBias=typeKey==='lag'?0.13:typeKey==='tag'?0.055:typeKey==='tp'?-0.10:-0.12;
 var callBias=typeKey==='lp'?0.07:typeKey==='tp'?0.035:0;
 var foldThreshold=preflop
  ? clamp(0.59-(Number(t.vpip)||0.2)*0.43+(facedRaise?0.14:0)+(typeKey==='tp'?0.015:0),0.28,0.82)
  : 0;
 var min=minRaise();
 var maxTarget=totalStack;
 function targetAmount(target){
  target=clamp(Math.ceil(target/bb)*bb,0,maxTarget);
  return amount(p,target);
 }
 function makeRaise(){
  var potSize=Math.max(bb,pot+call);
  var sizeFactor=strength>0.88?0.72:strength>0.80?0.58:0.42;
  var target=Math.max(min,A.currentBet+Math.max(A.lastRaise||bb,Math.round(potSize*sizeFactor)));
  target=Math.min(target,maxTarget);
  var n=targetAmount(target);
  if(n>=min&&n>A.currentBet)return {a:'raise',n:n};
  return null;
 }
 // Preflop: hand quality, position and prior aggression govern entry.
 if(preflop){
  var preScore=clamp(pre+positionAdjust+noise,0,1);
  if(call===0){
   // Big blind checks for free; otherwise avoid turning every unopened pot into a raise.
   if(p.position==='BB'&&A.currentBet===A.roundBet[p.seat])return {a:'check'};
   var openThreshold=clamp(0.60-(Number(t.vpip)||0.2)*0.43+(typeKey==='tp'?0.015:0),0.30,0.72);
   if(preScore<openThreshold&&rnd()>t.bluff*0.45)return {a:'check'};
   var openChance=clamp((preScore-openThreshold)*1.8+(t.post||0.5)*0.28+raiseBias,0.08,0.82);
   if(canRespond&&rnd()<openChance){
    var openMult=preScore>0.82?3.1:preScore>0.68?2.7:2.35;
    var openTarget=Math.min(maxTarget,Math.max(bb*2,Math.round(bb*openMult)));
    var openAmount=targetAmount(openTarget);
    if(openAmount>=bb)return {a:'bet',n:openAmount};
   }
   return {a:'check'}
  }
  var threshold=foldThreshold+(early?0.035:late?-0.025:0);
  var costRatio=call/Math.max(1,stack);
  if(preScore<threshold&&rnd()>t.bluff*0.25)return {a:'fold'};
  if(costRatio>0.24&&preScore<0.76)return {a:'fold'};
  if(canRespond&&preScore>threshold+0.22&&rnd()<clamp((t.raise||0.4)+raiseBias,0.18,0.88)){
   var pr=makeRaise();if(pr)return pr;
  }
  if(call>=stack){
   if(canRespond&&preScore>0.76&&effectiveBB<=12&&rnd()<0.72)return {a:'allin'};
   return preScore>=threshold?{a:'call'}:{a:'fold'}
  }
  if(effectiveBB<=8&&preScore>0.78&&canRespond&&rnd()<0.22)return {a:'allin'};
  if(preScore+looseness+callBias>=threshold||callOdds>0.22&&preScore>threshold-0.08)return {a:'call'};
  return {a:'fold'}
 }
 // Postflop: estimate equity against the number of opponents still in the hand.
 var score=E.evaluate(A.board.concat(p.hand));
 var category=score>>>20;
 var madeStrength=category>=5?0.16:category===4?0.12:category===3?0.10:category===2?0.055:category===1?0.025:0;
 var adjustedEq=clamp(eq+madeStrength*0.25,0,1);
 var callCost=call/Math.max(1,stack);
 var callThreshold=callOdds+0.025-looseness-callBias;
 if(callCost>0.20)callThreshold+=0.045;
 if(callCost>0.40)callThreshold+=0.075;
 if(liveOpponents.length>=3)callThreshold+=0.025;
 if(call>0){
  if(adjustedEq<callThreshold&&rnd()>t.bluff*0.12)return {a:'fold'};
  if(canRespond&&adjustedEq>0.80&&rnd()<clamp((t.raise||0.4)*0.55+raiseBias,0.12,0.72)){
   // Deep stacks prefer a normal value raise; shove only when genuinely short.
   if(effectiveBB<=7&&adjustedEq>0.84&&rnd()<0.35)return {a:'allin'};
   var raised=makeRaise();if(raised)return raised;
  }
  if(call>=stack){
   if(canRespond&&adjustedEq>=Math.max(0.62,callOdds+0.12)&&effectiveBB<=10&&rnd()<0.72)return {a:'allin'};
   return adjustedEq>=callOdds+0.10?{a:'call'}:{a:'fold'}
  }
  if(effectiveBB<=6&&adjustedEq>0.78&&canRespond&&rnd()<0.18)return {a:'allin'};
  return {a:'call'}
 }
 // No bet to call: value-bet made hands and strong draws, with restrained bluffs.
 if(!canRespond)return {a:'check'};
 var valueThreshold=typeKey==='tp'?0.69:typeKey==='tag'?0.62:typeKey==='lag'?0.57:0.59;
 var betProbability=clamp((adjustedEq-valueThreshold)*2.15+(t.post||0.5)*0.20+Math.max(0,t.bluff||0)*0.16,0,0.78);
 if(adjustedEq>valueThreshold&&rnd()<betProbability){
  var potFraction=adjustedEq>0.86?0.68:adjustedEq>0.75?0.52:0.34;
  if(typeKey==='lag')potFraction+=0.08;
  if(typeKey==='lp')potFraction-=0.06;
  var betTarget=Math.min(maxTarget,Math.max(bb,Math.round(Math.max(bb,pot)*clamp(potFraction,0.25,0.80))));
  var betAmount=targetAmount(betTarget);
  if(betAmount>=bb)return {a:'bet',n:betAmount};
 }
 if(effectiveBB<=6&&adjustedEq>0.80&&canRespond&&rnd()<0.12)return {a:'allin'};
 return {a:'check'}
}
function initDeck(){A.deck=shuffle(Array.from({length:52},function(_,i){return i}))}
function deal(){return A.deck.pop()}
function blind(p,n){var x=Math.min(n,p.stack);p.stack-=x;p.contrib=x;A.roundBet[p.seat]=x;A.pot+=x;if(!p.stack)p.allin=true}
function contribute(p,n){n=Math.max(0,Math.min(n,p.stack));p.stack-=n;A.roundBet[p.seat]+=n;p.contrib=(p.contrib||0)+n;A.pot+=n;if(!p.stack)p.allin=true;return n}
function resetHand(){
 if(alive().length<=1){finish();return}
 A.handNo++;A.epoch++;A.pending=false;
 if(A.handNo>1&&A.handNo%8===1){var next=[200,300,400,600,800,1200,1600,2400,3200,4800,6400],i=Math.min(Math.floor((A.handNo-1)/8),next.length-1);A.blinds=[next[i]/2,next[i]]}
 A.dealer=nextSeat(A.dealer);A.board=[];A.street='preflop';A.currentBet=0;A.lastRaise=A.blinds[1];A.pot=0;A.acted=[false,false,false,false];A.roundBet=[0,0,0,0];A.raiseLocked=[false,false,false,false];A.history=[];A.awards=[];A.handOver=false;A.showdownRevealed=false;initDeck();
 A.players.forEach(function(p){p.hand=[];p.fold=false;p.allin=false;p.contrib=0;p.showdownScore=0});
 for(var k=0;k<2;k++)for(var j=0;j<4;j++){var p=A.players[(A.dealer+j)%4];if(!p.out)p.hand.push(deal())}
 var blindSeats=Rules.blindSeats(A.players,A.dealer),sb=blindSeats.sb,bb=blindSeats.bb;
 blind(A.players[sb],A.blinds[0]);blind(A.players[bb],A.blinds[1]);A.currentBet=A.roundBet[bb];
 A.players.forEach(function(p){p.position=p.seat===A.dealer?(blindSeats.headsUp?'BTN/SB':'BTN'):p.seat===sb?'SB':p.seat===bb?'BB':'UTG'});
 A.actor=nextSeat(bb);A.message='Hand #'+A.handNo+' / Blinds '+money(A.blinds[0])+'/'+money(A.blinds[1]);render();advance()
}
function roundDone(){return Rules.roundComplete(A)}
function act(seat,a,n){
 var p=A.players[seat];if(p.out||p.fold||p.allin)return false;
 var legal=legalActions(p);
 if((a==='bet'&&!legal.bet)||(a==='raise'&&!legal.raise)||(a==='allin'&&!legal.allin))return false;
 var call=Math.max(0,A.currentBet-A.roundBet[seat]),text='';
 if(a==='fold'){if(call===0)return false;p.fold=true;text='フォールド'}
 else if(a==='check'){if(call)return false;text='チェック'}
 else if(a==='call'){var paid=Math.min(call,p.stack);contribute(p,paid);text=call?'コール'+(paid<call?'（オールイン）':''):'チェック'}
 else if(a==='bet'){
   if(A.currentBet)return false;n=Math.min(p.stack,Math.max(A.blinds[1],n||A.blinds[1]));contribute(p,n);A.currentBet=A.roundBet[seat];A.lastRaise=n;A.acted=A.players.map(function(q){return q.out||q.fold||q.allin});A.acted[seat]=true;text='ベット '+money(n)
 }else if(a==='raise'){
   var min=minRaise(),target=Math.min(p.stack+A.roundBet[seat],Math.max(min,n||min)),add=target-A.roundBet[seat];
   if(add<=call)return false;var rb=target-A.currentBet,prevRaise=A.lastRaise;contribute(p,add);A.currentBet=target;if(rb>=prevRaise){A.lastRaise=rb;A.acted=A.players.map(function(q){return q.out||q.fold||q.allin});A.raiseLocked=A.players.map(function(){return false})}else{A.raiseLocked=A.players.map(function(q,i){return A.acted[i]||q.out||q.fold||q.allin})}A.acted[seat]=true;text='レイズ '+money(target)
 }else if(a==='allin'){
   var target2=A.roundBet[seat]+p.stack,before=A.currentBet,prevRaise=A.lastRaise;contribute(p,p.stack);
   if(target2>before){var rb2=target2-before;A.currentBet=target2;if(rb2>=prevRaise){A.lastRaise=rb2;A.acted=A.players.map(function(q){return q.out||q.fold||q.allin});A.raiseLocked=A.players.map(function(){return false})}else{A.raiseLocked=A.players.map(function(q,i){return A.acted[i]||q.out||q.fold||q.allin})}A.acted[seat]=true}
   text=target2>before?'オールイン':'オールイン（コール）'
 }
 if(!text)return false;
 A.acted[seat]=true;A.history.push({seat:seat,text:text});A.actor=nextActionSeat(seat);render();return true
}
function street(){
 if(A.street==='preflop'){A.deck.pop();A.board.push(deal(),deal(),deal());A.street='flop'}
 else if(A.street==='flop'){A.deck.pop();A.board.push(deal());A.street='turn'}
 else if(A.street==='turn'){A.deck.pop();A.board.push(deal());A.street='river'}
 else{return}
 A.currentBet=0;A.lastRaise=A.blinds[1];A.roundBet=[0,0,0,0];A.raiseLocked=[false,false,false,false];A.acted=A.players.map(function(p){return p.out||p.fold||p.allin});A.actor=nextActionSeat(A.dealer);A.message=A.street==='flop'?'Flop':A.street==='turn'?'Turn':'River';render();advance()
}
function foldWin(){
 if(A.handOver)return false;
 var c=contenders();if(c.length!==1)return false;var p=c[0],won=A.pot;
 p.stack+=won;A.awards=[{seat:p.seat,amount:won}];
 A.message=p.name+' が勝利（他のプレイヤーがフォールド）・'+money(won)+'獲得';A.pot=0;endHand();return true
}
function showdown(){
 if(A.handOver)return;
 A.showdownRevealed=true;
 var b=A.board,all=A.players.filter(function(p){return !p.out}),scores=all.map(function(p){return{p:p,s:E.evaluate(p.hand.concat(b))}});
 A.players.forEach(function(p){var z=scores.find(function(x){return x.p===p});p.showdownScore=z?z.s:0});
 var settlement=window.DealMiniGamePots.settle(all,scores,A.basePot||0,A.dealer);
 settlement.awards.forEach(function(a){a.player.stack+=a.amount});
 var awardMap={};settlement.awards.forEach(function(a){awardMap[a.player.seat]=(awardMap[a.player.seat]||0)+a.amount});
 A.awards=Object.keys(awardMap).map(function(seat){return{seat:Number(seat),amount:awardMap[seat]}});
 var unique=[];settlement.winners.forEach(function(p){if(unique.indexOf(p)<0)unique.push(p)});
 var total=(A.basePot||0)+all.reduce(function(s,p){return s+(p.contrib||0)},0);
 var winnerText=unique.map(function(p){var z=scores.find(function(x){return x.p===p});return p.name+'「'+handDetail(z.s)+'」'}).join(' / ');
 var payoutPlayers=Object.keys(awardMap).map(function(seat){return A.players[Number(seat)]}).filter(Boolean);
 var payoutText=payoutPlayers.map(function(p){var z=scores.find(function(x){return x.p===p});return p.name+'：獲得 '+money(awardMap[p.seat])+'（'+handDetail(z?z.s:0)+'）'}).join('\n');
 if(unique.length===1)A.message='勝者：'+winnerText+'・'+money(awardMap[unique[0].seat]||0)+'獲得（総額 '+money(total)+'）';
 else if(settlement.potCount===1)A.message='引き分け：'+winnerText+'・'+money(total)+'を分配';
 else A.message='ポット別配当（総額 '+money(total)+'）\n'+payoutText;
 A.pot=0;endHand()
}
function endHand(){
 A.players.forEach(function(p){p.contrib=0;p.roundBet=0;p.allin=false});A.handOver=true;A.awaiting=false;render()
}
function nextHand(){
 if(!A.handOver||A.finished)return;
 A.knownScenarioEV=false;A.handOver=false;A.basePot=0;A.epoch++;A.pending=false;
 A.players.forEach(function(p){if(p.stack<=0)p.out=true});
 if(alive().length<=1)finish();else resetHand();
}
function finish(){A.finished=true;var w=alive()[0];A.message=w?w.name+' の優勝！':'ゲーム終了';render()}
function fallbackCpuAction(p){
 var legal=legalActions(p);
 if(legal.check)return{a:'check'};
 if(legal.call)return{a:'call'};
 if(legal.allin)return{a:'allin'};
 return{a:'fold'};
}
function advance(){
 if(A.finished||A.handOver)return;
 if(foldWin())return;
 if(roundDone()){if(A.street==='river')showdown();else street();return}
 var seat=A.actor;
 if(seat<0||!A.players[seat]||A.players[seat].out||A.players[seat].fold||A.players[seat].allin){
   seat=nextActionSeat(A.players,seat<0?A.dealer:seat);
   A.actor=seat;
   if(seat<0){if(Rules.allInRunout(A)){if(A.street==='river')showdown();else street();}return}
 }
 var p=A.players[seat];
 if(!p||p.out||p.fold||p.allin){A.actor=nextActionSeat(A.players,seat);advance();return}
 /* 同じベット額まで既に投入済みで行動済みの席には、同一ラウンドで再度ターンを渡さない。 */
 if(A.acted[p.seat]&&A.roundBet[p.seat]===A.currentBet){
   A.actor=nextActionSeat(A.players,seat);
   if(A.actor!==-1)advance();
   return;
 }
 if(p.seat===0){A.awaiting=true;A.pending=false;render();return}
 A.awaiting=false;
 if(A.pending)return;
 A.pending=true;
 var epoch=A.epoch,handNo=A.handNo,actor=seat;
 setTimeout(function(){
   if(A.finished||A.handOver||A.epoch!==epoch||A.handNo!==handNo||A.actor!==actor){A.pending=false;return}
   var cpu=A.players[actor];
   if(!cpu||cpu.out||cpu.fold||cpu.allin){A.pending=false;advance();return}
   var d=ai(cpu);
   if(d.a==='raise'&&A.raiseLocked[cpu.seat])d={a:(A.currentBet>A.roundBet[cpu.seat]?'call':'check')};
   var ok=act(cpu.seat,d.a,d.n);
   if(!ok)ok=act(cpu.seat,(fallbackCpuAction(cpu)).a,(fallbackCpuAction(cpu)).n);
   A.pending=false;
   if(!ok){
     cpu.fold=true;
     A.history.push({seat:cpu.seat,text:'フォールド（自動処理）'});
     A.actor=nextActionSeat(A.players,cpu.seat);
     render();
   }
   advance();
 },460)
}
function human(a){
 if(!A.awaiting||A.actor!==0||A.finished)return;
 var p=A.players[0],n=Number($('amount').value)||0,legal=legalActions(p);
 if(!legal[a])return;
 if((a==='bet'||a==='raise')&&!act(0,a,n))return;
 if(a!=='bet'&&a!=='raise'&&!act(0,a,n))return;
 A.awaiting=false;advance()
}

function validImportedPayload(payload){
 if(!payload||payload.version!==1||!payload.snapshot)return false;
 var d=payload.snapshot,board=d.board;
 if(!Array.isArray(board)||board.length!==5||!board.every(function(c){return Number.isInteger(c)&&c>=-1&&c<52}))return false;
 var boardCount=board.filter(function(c){return c>=0}).length;
 if(boardCount!==0&&boardCount!==3&&boardCount!==4&&boardCount!==5)return false;
 if(boardCount===3&&(!board.slice(0,3).every(function(c){return c>=0})||board.slice(3).some(function(c){return c>=0})))return false;
 if(boardCount===4&&(!board.slice(0,4).every(function(c){return c>=0})||board[4]>=0))return false;
 if(boardCount===5&&!board.every(function(c){return c>=0}))return false;
 var count=d.mode==='random'?1+(Number(d.opp)||1):Number(d.n);
 if(!Number.isInteger(count)||count<2||count>4||!Array.isArray(d.players)||d.players.length<count)return false;
 var known=[];
 for(var i=0;i<(d.mode==='random'?1:count);i++){
  var hand=d.players[i];
  if(!Array.isArray(hand)||hand.length!==2||!hand.every(function(c){return Number.isInteger(c)&&c>=0&&c<52}))return false;
  known=known.concat(hand);
 }
 known=known.concat(board.filter(function(c){return c>=0}));
 return new Set(known).size===known.length;
}
function startImported(payload){
 var d=payload.snapshot,board=d.board.slice(),activeCount=d.mode==='random'?1+(Number(d.opp)||1):Number(d.n);
 var settings=payload.settings||{},startingStack=Number(settings.stack)||20000,smallBlind=Number(settings.smallBlind)||100,bigBlind=Number(settings.bigBlind)||200,startPot=Number.isFinite(Number(settings.startPot))?Math.max(0,Number(settings.startPot)):300;
 sessionStartStack=startingStack;
 var used=board.filter(function(c){return c>=0}),knownHands=d.mode==='random'?d.players.slice(0,1):d.players.slice(0,activeCount);
 knownHands.forEach(function(hand){used=used.concat(hand)});
 A.players=[];
 for(var i=0;i<4;i++){
  A.players.push({seat:i,name:NAMES[i],type:['tag','lag','tp','lp'][i],stack:startingStack,out:i>=activeCount,hand:[],fold:false,allin:false,contrib:0,showdownScore:0});
 }
 A.handNo=1;A.knownScenarioEV=d.mode==='known';A.dealer=activeCount-1;A.blinds=[smallBlind,bigBlind];A.street=board.filter(function(c){return c>=0}).length===0?'preflop':board.filter(function(c){return c>=0}).length===3?'flop':board.filter(function(c){return c>=0}).length===4?'turn':'river';
 A.currentBet=0;A.lastRaise=A.blinds[1];A.actor=0;A.acted=[false,false,false,false];A.roundBet=[0,0,0,0];A.pot=0;A.basePot=0;A.history=[];A.message='解析局面を引き継ぎました';A.awaiting=false;A.finished=false;A.handOver=false;A.awards=[];A.raiseLocked=[false,false,false,false];A.epoch++;A.pending=false;
 A.deck=shuffle(Array.from({length:52},function(_,i){return i}).filter(function(c){return used.indexOf(c)<0}));
 for(var j=0;j<activeCount;j++){
  var hand=knownHands[j];
  A.players[j].hand=hand?hand.slice():[deal(),deal()];
 }
 A.board=board.filter(function(c){return c>=0});
 A.showdownRevealed=false;
 // Use the same blind rotation as a normal hand, including the heads-up
 // rule (dealer posts the small blind).
 var blindSeats=Rules.blindSeats(A.players,A.dealer),sb=blindSeats.sb,bb=blindSeats.bb;
 if(A.street==='preflop'){
  blind(A.players[sb],A.blinds[0]);blind(A.players[bb],A.blinds[1]);A.currentBet=A.roundBet[bb];A.actor=nextActionSeat(bb);
 }else{
  // ポット額は解析画面から取得できないため、ミニゲームの初期ポットを使う。
  A.pot=startPot;A.basePot=startPot;A.actor=nextSeat(A.dealer);
 }
 A.players.forEach(function(p){p.position=p.out?'':p.seat===A.dealer?(blindSeats.headsUp?'BTN/SB':'BTN'):p.seat===sb?'SB':p.seat===bb?'BB':'UTG'});
 render();advance();
}

function restart(){
 A.knownScenarioEV=false;A.players=[];A.finished=false;A.handNo=0;A.dealer=3;A.blinds=[100,200];A.pot=0;A.basePot=0;sessionStartStack=20000;
 ['tag','lag','tp','lp'].forEach(function(t,i){A.players.push({seat:i,name:NAMES[i],type:t,stack:20000,out:false,hand:[],fold:false,allin:false})});
 resetHand()
}
function card(c){var suit=c&3,cls=['spade','heart','diamond','club'][suit];return '<span class="card '+cls+'"><span class="rank">'+R[c>>2]+'</span><span class="suit">'+S[suit]+'</span></span>'}
function render(){
 if(A.handNo!==actionEVLastHand){actionEVLastHand=A.handNo;actionEVUserClosed=false;}
 if(A.awaiting&&A.actor===0&&!actionEVUserClosed)actionEVOpen=true;
 var profitNode=$('sessionProfit');if(profitNode){var profit=(A.players[0]?A.players[0].stack:sessionStartStack)-sessionStartStack;profitNode.textContent=(profit>0?'+':profit<0?'−':'±')+money(Math.abs(profit));profitNode.classList.toggle('positive',profit>0);profitNode.classList.toggle('negative',profit<0);}
 $('msg').textContent=A.message||'';$('street').textContent=A.street==='preflop'?'PREFLOP':A.street.toUpperCase();$('info').textContent='Hand #'+A.handNo+'　Blinds '+money(A.blinds[0])+'/'+money(A.blinds[1]);
 var chipCount=A.pot<=0?0:Math.min(10,Math.max(1,Math.ceil(Math.log2(A.pot/Math.max(1,A.blinds[1])+1)*2)));$('potValue').textContent=money(A.pot);$('potChips').innerHTML=Array.from({length:chipCount},function(_,i){return '<span class="chip" style="bottom:'+(i*3)+'px"></span>'}).join('');
 var boardGrowing=A.board.length>lastRenderedBoardCount;
 $('board').innerHTML=A.board.map(function(c,i){var markup=card(c);return boardGrowing&&i>=lastRenderedBoardCount?markup.replace('class="card ','class="card reveal '):markup}).join('')||'<span class="empty">—</span>';
 lastRenderedBoardCount=A.board.length;
 var decisionCards=$('turnHeroCards');if(decisionCards)decisionCards.innerHTML=(A.players[0]&&A.players[0].hand?A.players[0].hand.map(card).join(''):'');var decisionPot=$('decisionPot');if(decisionPot)decisionPot.textContent=money(A.pot);var decisionCall=$('decisionCall');if(decisionCall)decisionCall.textContent=money(Math.max(0,(Number(A.currentBet)||0)-((A.roundBet&&Number(A.roundBet[0]))||0)));
 $('players').innerHTML=A.players.map(function(p){
   var st=p.out?'脱落':p.fold?'フォールド':p.allin?'オールイン':p.seat===A.actor&&!A.handOver?'行動中':'';
   // Opponent cards are revealed only at showdown, and only for live hands.
   var hide=p.seat!==0&&(!A.showdownRevealed||p.fold||p.out);
   var award=A.awards.find(function(a){return a.seat===p.seat});
   var tone=p.seat===0?'':('<span class="typeTag">'+(TYPE_TONES[p.type]||'')+'</span>');
   var badge=award?'<span class="resultBadge">+'+money(award.amount)+'</span>':'';
   var lastAction=null;for(var hi=A.history.length-1;hi>=0;hi--){if(A.history[hi].seat===p.seat){lastAction=A.history[hi].text;break;}}
   var actionKind=lastAction&&/フォールド/.test(lastAction)?'fold':lastAction&&/レイズ/.test(lastAction)?'raise':lastAction&&/ベット/.test(lastAction)?'bet':lastAction&&/オールイン/.test(lastAction)?'allin':lastAction&&/コール/.test(lastAction)?'call':lastAction&&/チェック/.test(lastAction)?'check':'';
   var actionBadge=lastAction?'<span class="actionBadge '+actionKind+'">'+lastAction+'</span>':'';
   var bet=A.roundBet[p.seat]||0,chipCount=bet<=0?0:Math.min(5,Math.max(1,Math.ceil(Math.log2(bet/Math.max(1,A.blinds[1]/2)+1))));
   var placedChips=chipCount?'<span class="betChips" aria-label="このストリートの投入チップ">'+Array.from({length:chipCount},function(){return '<span class="betChip"></span>'}).join('')+'</span>':'';
   return '<section class="player '+(p.seat===0?'hero ':'')+(p.out?' out ':'')+(award?'winner ':'')+(p.seat===A.actor&&!A.handOver?'current':'')+'" data-seat="'+p.seat+'" aria-label="'+p.name+(st?'（'+st+'）':'')+'">'+actionBadge+'<div class="phead"><i style="background:'+COLORS[p.seat]+'"></i><b>'+p.name+'</b>'+tone+(p.seat===A.dealer?'<span class="dealerMark">D</span>':'')+'<small>'+(p.position?'<b>'+p.position+'</b> ・ ':'')+st+'</small>'+badge+'</div><div class="cards">'+(hide?'<span class="cardBack">◆</span><span class="cardBack">◆</span>':p.hand.map(card).join(' '))+'</div><div class="sideInfo"><div class="stack"><span class="sideLabel">所持</span><b>'+money(p.stack)+'</b></div><div class="betline">'+placedChips+'<span class="potLabel">投入 <b>'+money(bet)+'</b></span></div></div>'+(p.showdownScore&&A.showdownRevealed&&!p.fold?'<div class="made">'+handDetail(p.showdownScore)+'</div>':'')+'</section>'
  }).join('');
  $('heroAnalysis').innerHTML=heroAnalysisMarkup();
 var evDetails=$('actionEvDetails');if(evDetails&&!evDetails.dataset.bound){evDetails.dataset.bound='1';evDetails.addEventListener('toggle',function(){actionEVOpen=evDetails.open;if(!evDetails.open&&A.awaiting&&A.actor===0)actionEVUserClosed=true;else if(evDetails.open)actionEVUserClosed=false;});}
  $('log').innerHTML=A.history.slice(-7).map(function(h){return '<div><b>'+A.players[h.seat].name+'</b> '+h.text+'</div>'}).join('');
  var p=A.players[0],legal=legalActions(p),call=legal.callAmount;
  var turnLabel=A.finished?'優勝！':A.handOver?(A.awards.some(function(a){return a.seat===0})?'このHandで勝利！':'このHandは終了'):A.awaiting?'あなたの番':'CPUが考えています…';
  var heroAward=A.awards.find(function(a){return a.seat===0});var winner=A.awards.length?A.awards.map(function(a){return A.players[a.seat]}).filter(Boolean)[0]:null;var heroShowdown=A.players[0].showdownScore>0;var payableCall=Math.min(call,Math.max(0,A.players[0].stack));var turnMeta=A.finished?'ゲーム終了':A.handOver?(heroAward?(heroShowdown?'勝因：'+handDetail(A.players[0].showdownScore):'他のプレイヤーがフォールド'):winner?'勝者：'+winner.name:'このHand終了'):'POT '+money(A.pot);
  var turnCard=$('turnCard');turnCard.classList.toggle('active',A.awaiting&&!A.finished&&!A.handOver);$('nextBtn').style.display=A.handOver&&!A.finished?'block':'none';
  $('turnLabel').textContent=turnLabel;$('turnMeta').textContent=turnMeta;
  $('hint').textContent=A.awaiting?(call?'必要なコール額を確認。レイズする場合は金額をスライダーで調整します。':'チェックは無料です。ベットする場合はスライダーか金額プリセットで調整します。'):(A.handOver?'結果を確認して「次のHandへ」。':A.finished?'「最初からやり直す」で再スタートできます。':'CPUが考えています…');
  $('toCall').textContent=A.awaiting?(call?'コール必要額 '+money(Math.min(call,Math.max(0,A.players[0].stack)))+(call>A.players[0].stack?'（オールイン）':''):'コール必要額 0'):' ';
  $('foldBtn').disabled=!A.awaiting||!legal.fold;
  $('callBtn').disabled=!A.awaiting||!(legal.call||legal.check);
  $('allinBtn').disabled=!A.awaiting||!legal.allin;
  $('callBtn').textContent=call?'コール '+money(Math.min(call,Math.max(0,A.players[0].stack)))+(call>A.players[0].stack?'（オールイン）':''):'チェック';
  var rangeStep=betStep(),shortAllInRaise=legal.allin&&legal.max>A.currentBet&&legal.max<legal.minRaise,shortAllInBet=legal.allin&&A.currentBet===0&&legal.max<A.blinds[1];
  var rangeMin=(shortAllInRaise||shortAllInBet)?legal.max:Math.min(legal.minRaise,legal.max||legal.minRaise),rangeMax=Math.max(rangeMin,legal.max);
  var startAmount=(shortAllInRaise||shortAllInBet)?legal.max:clamp(legal.minRaise,rangeMin,rangeMax),snapAmount=clamp(rangeMin+Math.round((startAmount-rangeMin)/rangeStep)*rangeStep,rangeMin,rangeMax);
  $('amountLabel').textContent=A.currentBet?'レイズ後の合計額':'ベット後の合計額';
  $('amountSlider').min=rangeMin;$('amountSlider').max=rangeMax;$('amountSlider').step=1;$('amountSlider').value=snapAmount;
  $('amount').value=$('amountSlider').value;$('amount').min=rangeMin;$('amount').max=rangeMax;
  $('amountReadout').textContent=money(Number($('amount').value));$('amountMinLabel').textContent='最小 '+money(rangeMin);$('amountMaxLabel').textContent='最大 '+money(rangeMax);$('stepLabel').textContent='刻み幅 '+money(rangeStep);
  updateActionCostSummary();
  $('amountSlider').disabled=!A.awaiting||!(legal.bet||legal.raise||shortAllInRaise||shortAllInBet);
  $('betBtn').disabled=!A.awaiting||!(legal.bet||legal.raise||shortAllInRaise||shortAllInBet);
  var canSize=A.awaiting&&(legal.bet||legal.raise||shortAllInRaise||shortAllInBet);
  $('minusStep').disabled=!canSize||Number($('amountSlider').value)<=rangeMin;
  $('plusStep').disabled=!canSize||Number($('amountSlider').value)>=rangeMax;
  updatePresetButtons(canSize);
  $('callBtn').classList.toggle('primary',!!(legal.call||legal.check));
  $('betBtn').classList.toggle('primary',!(legal.call||legal.check)&&(legal.bet||legal.raise));
  $('allinBtn').classList.toggle('primary',!((legal.call||legal.check)||(legal.bet||legal.raise))&&legal.allin);
  updateBetActionLabel();
  renderActionEV();
}
function renderActionEV(){
 var box=$('actionEvPanel'),details=$('actionEvDetails');
 if(!box)return;
 if(details&&!details.dataset.evToggleBound){details.addEventListener('toggle',function(){actionEVOpen=details.open});details.dataset.evToggleBound='1'}
 if(window.DealMiniGameEV)box.innerHTML=window.DealMiniGameEV.renderMarkup({
  players:A.players,board:A.board,street:A.street,handNo:A.handNo,actor:A.actor,awaiting:A.awaiting,
  currentBet:A.currentBet,roundBet:A.roundBet,pot:A.pot,blinds:A.blinds,legal:legalActions(A.players[0]),knownHands:A.knownScenarioEV,engine:E
 },Number($('amount').value));
 else box.innerHTML='<div class="evStatus">簡易EVエンジンを読み込めません。</div>';
}
function updateBetActionLabel(){var amountValue=money(Number($('amount').value)||0),p=A.players[0],l=legalActions(p),shortAllInRaise=l.allin&&l.max>A.currentBet&&l.max<l.minRaise,shortAllInBet=l.allin&&A.currentBet===0&&l.max<A.blinds[1];$('amountLabel').textContent=A.currentBet>0?'レイズ後の合計額':'ベット後の合計額';$('betBtn').textContent=((shortAllInRaise||shortAllInBet)?'オールイン ':A.currentBet?'レイズ ':'ベット ')+amountValue}
function betSizingContext(){return {street:A.street,currentBet:A.currentBet,roundBet:A.roundBet[0],bigBlind:A.blinds[1],pot:A.pot,minRaise:minRaise()}}
function updatePresetButtons(canSize){var sizing=window.DealMiniGameBetSizing;if(!sizing)return;var defs=sizing.definitions(betSizingContext());Array.prototype.forEach.call(document.querySelectorAll('.presets button'),function(btn){var def=defs.find(function(item){return item.size===btn.dataset.size});if(def)btn.textContent=def.label;btn.disabled=!canSize})}
function betStep(){return Math.max(10,A.blinds[0]||10)}
function updateActionCostSummary(){var p=A.players[0];if(!p)return;var legal=legalActions(p),callCost=Math.min(legal.callAmount,Math.max(0,Number(p.stack)||0)),target=Math.max(0,Number($('amount').value)||0),cost=Math.min(Math.max(0,Number(p.stack)||0),Math.max(0,target-(Number(A.roundBet[0])||0))),shortRaise=legal.allin&&legal.max>A.currentBet&&legal.max<legal.minRaise,shortBet=legal.allin&&A.currentBet===0&&legal.max<A.blinds[1],canSize=A.awaiting&&(legal.bet||legal.raise||shortRaise||shortBet);$('callAfterStack').textContent=A.awaiting?money(Math.max(0,p.stack-callCost)):'—';$('raiseCostLabel').textContent=((shortRaise||shortBet)?'オールイン後':'ベット／レイズ後')+'の追加額 / 残り';$('raiseAfterStack').textContent=canSize?money(cost)+' / '+money(Math.max(0,p.stack-cost)):'—'}
function setRaiseTarget(target){var slider=$('amountSlider'),min=Number(slider.min)||0,max=Number(slider.max)||min,step=betStep();var next=clamp(min+Math.round((Number(target)-min)/step)*step,min,max);slider.value=next;$('amount').value=slider.value;$('amountReadout').textContent=money(Number(slider.value));$('minusStep').disabled=Number(slider.value)<=min;$('plusStep').disabled=Number(slider.value)>=max;updateActionCostSummary();updateBetActionLabel();renderActionEV()}
$('amountSlider').oninput=function(){ $('amount').value=this.value;$('amountReadout').textContent=money(Number(this.value));$('minusStep').disabled=Number(this.value)<=Number(this.min);$('plusStep').disabled=Number(this.value)>=Number(this.max);updateActionCostSummary();updateBetActionLabel();renderActionEV(); };
$('minusStep').onclick=function(){setRaiseTarget(Number($('amountSlider').value)-betStep())};
$('plusStep').onclick=function(){setRaiseTarget(Number($('amountSlider').value)+betStep())};
$('foldBtn').onclick=function(){human('fold')};$('callBtn').onclick=function(){var p=A.players[0],l=legalActions(p);human(l.call?'call':'check')};$('betBtn').onclick=function(){var p=A.players[0],l=legalActions(p),shortAllInRaise=l.allin&&l.max>A.currentBet&&l.max<l.minRaise,shortAllInBet=l.allin&&A.currentBet===0&&l.max<A.blinds[1];human(l.raise?'raise':l.bet?'bet':(shortAllInRaise||shortAllInBet)?'allin':'bet')};$('allinBtn').onclick=function(){if(!A.awaiting||!legalActions(A.players[0]).allin)return;if(!window.confirm('スタックをすべて投入してオールインしますか？'))return;human('allin')};$('nextBtn').onclick=nextHand;$('newBtn').onclick=function(){if(window.confirm('現在のゲームを終了して、最初からやり直しますか？\n\nこのHandの進行状況とスタックはリセットされます。'))restart()};Array.prototype.forEach.call(document.querySelectorAll('.presets button'),function(b){b.onclick=function(){var p=A.players[0],sizing=window.DealMiniGameBetSizing;if(!p||!A.awaiting||!sizing)return;var target=sizing.target(b.dataset.size,betSizingContext());setRaiseTarget(Math.min(p.stack+A.roundBet[0],target))}});
 var returnButton=$('returnAnalysisBtn');
 try{if(sessionStorage.getItem('dealscope-analysis-return-v1'))returnButton.classList.add('visible')}catch(e){}
 var imported=null;
 try{imported=JSON.parse(sessionStorage.getItem('dealscope-analysis-game-v1')||'null');sessionStorage.removeItem('dealscope-analysis-game-v1')}catch(e){}
 if(imported&&validImportedPayload(imported))startImported(imported);else restart();
})();
