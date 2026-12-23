import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,statSync,readFileSync,readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DownloadApps } from '../src/downloadApps.js';
import { Upstreams } from '../src/upstreams.js';

const KEY='private-app-key-1234567890abcdef';
const RADARR='http://nas:7878/radarr',SONARR='http://nas:8989';

// Answers like Radarr and Sonarr. `override(call)` may return a Response or throw to replace one answer.
function setup(databasePath=':memory:') {
    const state={calls:[],override:null,appName:null,version:null,movies:[{title:'Movie',tmdbId:1,imdbId:'tt0000001'}],
        series:[{title:'Show',tvdbId:100,imdbId:'tt0000010',seasons:[0,1,2].map(seasonNumber=>({seasonNumber,monitored:true}))}]};
    const fetch=async(raw,options={})=> {
        const url=new URL(raw),call={url:url.href,path:url.pathname.replace(/^.*\/api\/v3/,''),term:url.searchParams.get('term'),method:options.method || 'GET',headers:options.headers,body:options.body ? JSON.parse(options.body) : null};
        state.calls.push(call);
        const replaced=await state.override?.(call); if (replaced) return replaced;
        const sonarr=url.port==='8989';
        if (call.path==='/system/status') return Response.json({appName:state.appName || (sonarr ? 'Sonarr' : 'Radarr'),version:state.version || (sonarr ? '4.0.1.2' : '6.0.0.1')});
        if (call.path==='/qualityprofile') return Response.json([{id:4,name:'HD-1080p',items:[]},{id:5,name:'Any'}]);
        if (call.path==='/rootfolder') return Response.json([{id:1,path:'/media',accessible:true}]);
        if (call.path==='/movie/lookup') return Response.json(state.movies);
        if (call.path==='/series/lookup') return Response.json(state.series);
        if (/^\/series\/\d+$/.test(call.path)) return Response.json(call.method==='PUT' ? call.body : state.series[0]);
        return Response.json({id:1},{status:201});
    };
    const config={databasePath,upstreamTimeoutMs:5000};
    const apps=new DownloadApps(new Upstreams(config,fetch),config);
    const configure=async()=> {
        await apps.save('radarr',{url:RADARR,apiKey:KEY,qualityProfileId:4,rootFolder:'/media'});
        await apps.save('sonarr',{url:SONARR,apiKey:KEY,qualityProfileId:5,rootFolder:'/media'});
        state.calls.length=0;
    };
    const writes=()=>state.calls.filter(c=>c.method!=='GET');
    return {apps,state,configure,writes};
}

test('settings and errors never contain the API key',async()=> {
    const {apps,state,configure}=setup();
    assert.equal(apps.settings().radarr.configured,false);
    await configure();
    assert.deepEqual(apps.settings().radarr,{configured:true,url:RADARR,keySaved:true,qualityProfileId:4,rootFolder:'/media'});
    assert.ok(!JSON.stringify(apps.settings()).includes(KEY));
    state.override=()=> {throw new Error(`connect failed with ${KEY}`);};
    await assert.rejects(apps.addMovie('tt0000001'),error=>!`${error.stack}${JSON.stringify(error)}${error.cause || ''}`.includes(KEY));
    assert.ok(state.calls.every(c=>!c.url.includes(KEY) && c.headers['X-Api-Key']===KEY));
});

test('saved settings survive a restart with mode 0600',async t=> {
    const folder=mkdtempSync(join(tmpdir(),'download-apps-')); t.after(()=>rmSync(folder,{recursive:true,force:true}));
    const path=join(folder,'community.sqlite'),first=setup(path); await first.configure();
    assert.equal(statSync(join(folder,'download-apps.json')).mode & 0o777,0o600);
    assert.ok(readFileSync(join(folder,'download-apps.json'),'utf8').includes(KEY));
    assert.deepEqual(readdirSync(folder),['download-apps.json']);
    const second=setup(path); assert.deepEqual(second.apps.settings(),first.apps.settings());
    await second.apps.addMovie('tt0000001'); assert.equal(second.state.calls[0].headers['X-Api-Key'],KEY);
});

test('changing the URL requires the key again',async()=> {
    const {apps,state,configure}=setup(); await configure();
    const input={url:'http://elsewhere:7878',apiKey:'',qualityProfileId:4,rootFolder:'/media'};
    for (const action of ['test','save']) await assert.rejects(apps[action]('radarr',input),{message:'Enter the API key for this address',statusCode:400});
    assert.equal(state.calls.length,0);
    await apps.save('radarr',{...input,url:`${RADARR}/`,qualityProfileId:5});
    assert.equal(apps.settings().radarr.qualityProfileId,5);
});

test('base path and trailing slash are kept usable',async()=> {
    const {apps,state}=setup();
    await apps.test('radarr',{url:' http://nas:7878/radarr/ ',apiKey:KEY});
    assert.equal(state.calls[0].url,'http://nas:7878/radarr/api/v3/system/status');
});

test('unusable addresses are refused before anything is contacted',async()=> {
    const {apps,state}=setup();
    for (const url of ['','nas:7878','ftp://nas','http://user:pass@nas','http://nas/?a=1','http://nas/#x']) await assert.rejects(apps.test('radarr',{url,apiKey:KEY}),{statusCode:400});
    await assert.rejects(apps.test('constructor',{url:RADARR,apiKey:KEY}),{statusCode:404});
    assert.equal(state.calls.length,0);
});

test('test rejects the wrong app and Sonarr 3',async()=> {
    const {apps,state}=setup();
    assert.deepEqual(await apps.test('sonarr',{url:SONARR,apiKey:KEY}),{version:'4.0.1.2',qualityProfiles:[{id:4,name:'HD-1080p'},{id:5,name:'Any'}],rootFolders:['/media']});
    state.version='5.0.0.3119'; assert.equal((await apps.test('sonarr',{url:SONARR,apiKey:KEY})).version,'5.0.0.3119');
    state.version='3.0.10.1567';
    await assert.rejects(apps.test('sonarr',{url:SONARR,apiKey:KEY}),{message:'Sonarr 4 or newer is needed'});
    state.appName='Radarr';
    await assert.rejects(apps.test('sonarr',{url:SONARR,apiKey:KEY}),{message:'This address is not Sonarr'});
});

test('save accepts only a profile and folder the app offers',async()=> {
    const {apps}=setup();
    for (const wrong of [{qualityProfileId:9},{rootFolder:'/etc'}]) await assert.rejects(apps.save('radarr',{url:RADARR,apiKey:KEY,qualityProfileId:4,rootFolder:'/media',...wrong}),{statusCode:400});
    assert.equal(apps.settings().radarr.configured,false);
});

test('a new movie is posted with profile, folder and search',async()=> {
    const {apps,state,configure,writes}=setup(); await configure();
    assert.deepEqual(await apps.addMovie('tt0000001'),{existing:false});
    assert.equal(state.calls[0].term,'imdb:tt0000001');
    assert.equal(writes().length,1); assert.equal(writes()[0].path,'/movie');
    assert.deepEqual(writes()[0].body,{title:'Movie',tmdbId:1,imdbId:'tt0000001',qualityProfileId:4,rootFolderPath:'/media',monitored:true,minimumAvailability:'released',addOptions:{searchForMovie:true}});
});

test('an existing movie makes no POST',async()=> {
    const {apps,state,configure}=setup(); await configure(); state.movies[0].id=7;
    assert.deepEqual(await apps.addMovie('tt0000001'),{existing:true}); assert.equal(state.calls.length,1);
});

test('a POST answering 400 for a title that now exists counts as existing',async()=> {
    const {apps,state,configure,writes}=setup(); await configure();
    state.override=call=> {if (call.method==='POST' && call.path==='/movie') {state.movies[0].id=7; return new Response('[]',{status:400});}};
    assert.deepEqual(await apps.addMovie('tt0000001'),{existing:true}); assert.equal(writes().length,1);
    delete state.movies[0].id; state.override=call=>call.method==='POST' && new Response('[]',{status:400});
    await assert.rejects(apps.addMovie('tt0000001'),{message:'Radarr returned an error (400)',statusCode:502});
    state.override=call=> {if (call.method==='POST' && call.path==='/series') {state.series[0].id=3; return new Response('[]',{status:400});}};
    assert.deepEqual(await apps.addSeries('tt0000010',[2]),{existing:true});
    assert.equal(writes().at(-1).body.name,'SeasonSearch');
});

test('a new series monitors only requested seasons',async()=> {
    const {apps,configure,writes}=setup(); await configure();
    assert.deepEqual(await apps.addSeries('tt0000010',[2]),{existing:false});
    assert.equal(writes().length,1); const {path,body}=writes()[0];
    assert.equal(path,'/series');
    assert.deepEqual(body.seasons.map(s=>[s.seasonNumber,s.monitored]),[[0,false],[1,false],[2,true]]);
    assert.equal(body.monitorNewItems,'none'); assert.equal(body.seasonFolder,true); assert.equal(body.monitored,true);
    assert.equal(body.qualityProfileId,5); assert.equal(body.rootFolderPath,'/media');
    assert.deepEqual(body.addOptions,{monitor:'skip',searchForMissingEpisodes:true});
});

test('an existing series turns on the missing season and searches it',async()=> {
    const {apps,state,configure,writes}=setup(); await configure();
    Object.assign(state.series[0],{id:3,monitored:true,path:'/media/Show',seasons:[{seasonNumber:0,monitored:false},{seasonNumber:1,monitored:false},{seasonNumber:2,monitored:false}]});
    assert.deepEqual(await apps.addSeries('tt0000010',[2]),{existing:true});
    const [put,search]=writes(); assert.equal(writes().length,2);
    assert.equal(put.method,'PUT'); assert.equal(put.path,'/series/3'); assert.equal(put.body.path,'/media/Show');
    assert.deepEqual(put.body.seasons.map(s=>s.monitored),[false,false,true]);
    assert.deepEqual(search.body,{name:'SeasonSearch',seriesId:3,seasonNumber:2}); assert.equal(search.path,'/command');
    state.series[0].seasons[2].monitored=true; state.calls.length=0;
    await apps.addSeries('tt0000010',[2]); assert.deepEqual(writes().map(c=>c.path),['/command']);
});

test('an unknown season changes nothing',async()=> {
    const {apps,state,configure,writes}=setup(); await configure();
    const expected={message:'Sonarr does not list season 5 of this show',statusCode:502};
    await assert.rejects(apps.addSeries('tt0000010',[2,5]),expected);
    state.series[0].id=3; await assert.rejects(apps.addSeries('tt0000010',[2,5]),expected);
    assert.equal(writes().length,0);
});

test('refused key, server error, no answer and no match give their own messages',async()=> {
    const {apps,state,configure}=setup();
    const rejects=message=>assert.rejects(apps.addMovie('tt0000001'),{message,statusCode:502});
    await rejects('Radarr is not set up yet. Fill in its settings at the bottom of this page.');
    await configure();
    state.override=()=>new Response('',{status:401}); await rejects('Radarr did not accept the API key');
    state.override=()=>new Response('',{status:503}); await rejects('Radarr returned an error (503)');
    state.override=()=> {throw new TypeError('fetch failed');}; await rejects('Radarr could not be reached');
    state.override=null; state.movies[0].imdbId='tt0000002'; await rejects('Radarr found no match for tt0000001');
    state.movies=[]; await rejects('Radarr found no match for tt0000001');
});
