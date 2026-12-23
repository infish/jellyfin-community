import { readFileSync,writeFileSync,renameSync,unlinkSync } from 'node:fs';
import { dirname,join } from 'node:path';

const fail=(message,statusCode=502)=> {throw Object.assign(new Error(message),{statusCode});};
const clean=value=>typeof value==='string' ? value.trim() : '';
const TIMEOUT=30_000;
export const APPS={radarr:{label:'Radarr',type:'movie'},sonarr:{label:'Sonarr',type:'tv'}};

// Owns the Sonarr and Radarr settings and every call to them. Keys only ever leave in the X-Api-Key header.
export class DownloadApps {
    constructor(upstreams,config) {
        this.upstreams=upstreams; this.saved={};
        this.path=config.databasePath===':memory:' ? null : join(dirname(config.databasePath),'download-apps.json');
        if (this.path) {
            try {this.saved=JSON.parse(readFileSync(this.path,'utf8')) || {};}
            catch { /* Missing or unreadable settings show as not set up. */ }
        }
    }
    settings() {
        return Object.fromEntries(Object.keys(APPS).map(app=> {
            const {url='',apiKey,qualityProfileId=null,rootFolder=null}=this.saved[app] || {};
            return [app,{configured:!!apiKey,url,keySaved:!!apiKey,qualityProfileId,rootFolder}];
        }));
    }
    connection(app,input) {
        if (!Object.hasOwn(APPS,app)) fail('Unknown download app',404);
        let url;
        try {url=new URL(clean(input?.url));} catch { /* Reported below. */ }
        if (!url || !['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) fail(`Enter the full ${APPS[app].label} address, starting with http:// or https://`,400);
        const address=(url.origin+url.pathname).replace(/\/+$/,''),saved=this.saved[app];
        const apiKey=clean(input.apiKey) || (saved?.url===address ? saved.apiKey : '');
        if (!apiKey) fail('Enter the API key for this address',400);
        if (!/^[\x21-\x7e]{1,256}$/.test(apiKey)) fail('Enter a valid API key',400);
        return {url:address,apiKey};
    }
    // Never passes on upstream text or the original error: either could contain private details.
    async call(app,path,{method='GET',body,connection=this.saved[app]}={}) {
        const {label}=APPS[app];
        if (!connection?.apiKey) fail(`${label} is not set up yet. Fill in its settings at the bottom of this page.`);
        let status;
        try {
            return await this.upstreams.json(`${connection.url}/api/v3${path}`,{method,headers:{'X-Api-Key':connection.apiKey,...(body ? {'Content-Type':'application/json'} : {})},...(body ? {body:JSON.stringify(body)} : {})},TIMEOUT);
        } catch (error) {status=error.statusCode;}
        const message=status===401 ? `${label} did not accept the API key` : status ? `${label} returned an error (${status})` : `${label} could not be reached`;
        throw Object.assign(new Error(message),{statusCode:502,upstreamStatus:status});
    }
    async test(app,input) {
        const connection=this.connection(app,input),{label}=APPS[app];
        const status=await this.call(app,'/system/status',{connection});
        if (status?.appName!==label) fail(`This address is not ${label}`);
        if (app==='sonarr' && !(parseInt(status.version,10)>=4)) fail('Sonarr 4 or newer is needed');
        const [profiles,folders]=await Promise.all(['/qualityprofile','/rootfolder'].map(path=>this.call(app,path,{connection})));
        return {version:status.version,qualityProfiles:profiles.map(({id,name})=>({id,name})),rootFolders:folders.map(folder=>folder.path)};
    }
    async save(app,input) {
        const connection=this.connection(app,input),{label}=APPS[app],offered=await this.test(app,input);
        const {qualityProfileId,rootFolder}=input;
        if (!offered.qualityProfiles.some(profile=>profile.id===qualityProfileId) || !offered.rootFolders.includes(rootFolder)) fail(`Choose a quality profile and root folder from ${label}`,400);
        const next={...this.saved,[app]:{...connection,qualityProfileId,rootFolder}};
        if (this.path) {
            const temp=this.path+'.new';
            try {writeFileSync(temp,JSON.stringify(next),{mode:0o600}); renameSync(temp,this.path);}
            catch {try {unlinkSync(temp);} catch {} fail(`Could not save ${label} settings`,503);}
        }
        this.saved=next; return this.settings();
    }
    async lookup(app,kind,imdbId) {
        const results=await this.call(app,`/${kind}/lookup?${new URLSearchParams({term:`imdb:${imdbId}`})}`);
        const match=Array.isArray(results) && results.find(result=>result.imdbId===imdbId);
        return match || fail(`${APPS[app].label} found no match for ${imdbId}`);
    }
    // Returns the ID of the title when it turned out to be in the app already, otherwise null.
    async create(app,kind,imdbId,body) {
        const {qualityProfileId,rootFolder}=this.saved[app];
        try {await this.call(app,`/${kind}`,{method:'POST',body:{...body,qualityProfileId,rootFolderPath:rootFolder,monitored:true}}); return null;}
        catch (error) {
            if (error.upstreamStatus!==400) throw error;
            const {id}=await this.lookup(app,kind,imdbId);
            if (id>0) return id;
            throw error;
        }
    }
    async addMovie(imdbId) {
        const movie=await this.lookup('radarr','movie',imdbId);
        if (movie.id>0) return {existing:true};
        const id=await this.create('radarr','movie',imdbId,{...movie,minimumAvailability:'released',addOptions:{searchForMovie:true}});
        return {existing:!!id};
    }
    listed(series,seasons) {
        const missing=seasons.find(n=>!series.seasons?.some(season=>season.seasonNumber===n));
        if (missing!==undefined) fail(`Sonarr does not list season ${missing} of this show`);
    }
    async addSeries(imdbId,seasons) {
        const series=await this.lookup('sonarr','series',imdbId);
        let id=series.id>0 ? series.id : null;
        if (!id) {
            this.listed(series,seasons);
            // Monitor "skip" makes Sonarr follow the season flags sent here.
            id=await this.create('sonarr','series',imdbId,{...series,seasonFolder:true,monitorNewItems:'none',
                seasons:series.seasons.map(season=>({...season,monitored:seasons.includes(season.seasonNumber)})),addOptions:{monitor:'skip',searchForMissingEpisodes:true}});
            if (!id) return {existing:false};
        }
        const current=await this.call('sonarr',`/series/${id}`); this.listed(current,seasons);
        const off=season=>seasons.includes(season.seasonNumber) && !season.monitored;
        if (!current.monitored || current.seasons.some(off)) await this.call('sonarr',`/series/${id}`,{method:'PUT',
            body:{...current,monitored:true,seasons:current.seasons.map(season=>off(season) ? {...season,monitored:true} : season)}});
        for (const seasonNumber of seasons) await this.call('sonarr','/command',{method:'POST',body:{name:'SeasonSearch',seriesId:id,seasonNumber}});
        return {existing:true};
    }
}
