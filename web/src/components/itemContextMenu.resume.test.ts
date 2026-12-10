import { afterEach, expect, test, vi } from 'vitest';
import { Api } from '@jellyfin/sdk/lib/api';
import axios from 'axios';
const state=vi.hoisted(()=>({api:undefined as unknown,currentUser:'alice'}));
vi.mock('lib/jellyfin-apiclient',()=>({ServerConnections:{getApi:()=>state.api,getApiClient:()=>({getCurrentUserId:()=>state.currentUser})}}));
vi.mock('../scripts/browser',()=>({default:{tv:false}}));
vi.mock('../scripts/clipboard',()=>({copy:vi.fn()}));
vi.mock('../utils/dom',()=>({default:{parentWithClass:()=>null}}));
vi.mock('../lib/globalize',()=>({default:{translate:(key:string)=>key}}));
vi.mock('./actionSheet/actionSheet',()=>({default:{show:vi.fn(async()=> 'removefromcontinuewatching')}}));
vi.mock('./apphost',()=>({appHost:{supports:()=>false}}));
vi.mock('./router/appRouter',()=>({appRouter:{}}));
vi.mock('./itemHelper',()=>({default:new Proxy({},{get:()=>()=>false}),canEditPlaylist:()=>false}));
vi.mock('./playback/playbackmanager',()=>({playbackManager:{canPlay:()=>true,canQueue:()=>false,getCurrentPlayer:()=>null}}));
vi.mock('./toast/toast',()=>({default:vi.fn()}));
vi.mock('../scripts/settings/userSettings',()=>({}));
vi.mock('utils/query/queryClient',()=>({queryClient:{invalidateQueries:vi.fn(async()=>{})}}));
import menu, { getCommands } from './itemContextMenu';
import { queryClient } from 'utils/query/queryClient';
const item={Id:'movie',ServerId:'server',Type:'Movie',MediaType:'Video',CanDelete:false,UserData:{PlaybackPositionTicks:7000}};
const options={item,user:{Id:'alice',Policy:{IsAdministrator:false}}};
afterEach(()=>vi.clearAllMocks());
test('ordinary viewers get a separate remove-resume command, without delete permissions',async()=>{
 const commands=await getCommands(options);
 expect(commands.some(command=>command.id==='removefromcontinuewatching')).toBe(true);
 expect(commands.some(command=>command.id==='delete')).toBe(false);
 expect((await getCommands({...options,item:{...item,UserData:{PlaybackPositionTicks:0}}})).some(command=>command.id==='removefromcontinuewatching')).toBe(false);
});
test('episodes and other videos with progress get the command too, but not audio',async()=>{
 const has=async(extra:Record<string,unknown>)=>(await getCommands({...options,item:{...item,...extra}})).some(command=>command.id==='removefromcontinuewatching');
 expect(await has({Type:'Episode'})).toBe(true);
 expect(await has({Type:'Video'})).toBe(true);
 expect(await has({Type:'Audio',MediaType:'Audio'})).toBe(false);
});
test('removing resume updates only the current user and keeps watched state, counts and favourites',async()=>{
 const seen:{method:string,url:string,body:Record<string,unknown>|null}[]=[];
 const original={PlaybackPositionTicks:7000,Played:false,PlayCount:3,IsFavorite:true,LastPlayedDate:'2026-11-17T12:00:00Z',Key:'movie',PlayedPercentage:30};
 const users={alice:{...original},bob:{...original,PlaybackPositionTicks:9000}};
 state.api=new Api('https://fixture.invalid/jellyfin',{name:'fixture',version:'1'},{name:'fixture',id:'fixture'},'fixture-token',axios.create({adapter:async config=>{
  const url=new URL(config.url!,'https://fixture.invalid');expect(url.searchParams.get('userId')).toBe('alice');
  const body=config.data ? JSON.parse(config.data):null;seen.push({method:config.method!,url:url.pathname,body});
  if(config.method==='post')Object.assign(users.alice,body);
  return {status:200,statusText:'OK',headers:{},config,data:{...users.alice}};
 }}));
 const result=await menu.show(options);
 expect(seen.map(x=>[x.method,x.url])).toEqual([['get','/jellyfin/UserItems/movie/UserData'],['post','/jellyfin/UserItems/movie/UserData']]);
 expect(seen[1].body?.PlaybackPositionTicks).toBe(0);expect(seen[1].body).not.toHaveProperty('PlayedPercentage');
 expect(users.alice).toEqual({...original,PlaybackPositionTicks:0});expect(users.bob.PlaybackPositionTicks).toBe(9000);
 expect(result).toMatchObject({updated:true,command:'removefromcontinuewatching'});
 expect(queryClient.invalidateQueries).toHaveBeenCalledWith({queryKey:['User','alice','ResumeItems']});
});

test('server errors are reported without clearing caches or treating the removal as successful',async()=>{
 let calls=0;
 state.api=new Api('https://fixture.invalid/jellyfin',{name:'fixture',version:'1'},{name:'fixture',id:'fixture'},'fixture-token',axios.create({adapter:async()=>{calls++;throw new Error('Access denied');}}));
 await expect(menu.show(options)).rejects.toThrow('Access denied');
 expect(calls).toBe(1);expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
});
