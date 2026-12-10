import { afterEach, expect, test, vi } from 'vitest';
import { householdFeaturesEnabled } from './clientCompatibility';
const tv='Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/68.0.3440.106 Safari/537.36 WebAppManager';
afterEach(()=>vi.restoreAllMocks());
test.each([
 [tv,false,false],
 [tv.replace('Web0S','webOS'),false,false],
 [tv,true,true],
 [tv.replace('68.0.3440.106','87.0.4280.88'),true,true],
 ['Mozilla/5.0 (X11; Linux x86_64) Chrome/68.0.3440.106 Safari/537.36',false,true],
 ['Mozilla/5.0 (Windows NT 10.0) Chrome/140.0.0.0 Safari/537.36',true,true],
 ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',false,true],
 ['Mozilla/5.0 (SMART-TV; Linux; Tizen 5.5) AppleWebKit/537.36',false,true]
])('client %s with replaceChildren=%s enables custom features=%s',(ua,capable,expected)=>{
 vi.spyOn(navigator,'userAgent','get').mockReturnValue(ua);
 if(!capable) {
  vi.spyOn(Element.prototype,'replaceChildren');
  Object.defineProperty(Element.prototype,'replaceChildren',{value:undefined,configurable:true,writable:true});
 }
 expect(householdFeaturesEnabled()).toBe(expected);
});
test('old webOS has no custom routes in either interface; standard routes remain',async()=>{
 vi.spyOn(navigator,'userAgent','get').mockReturnValue(tv);
 vi.spyOn(Element.prototype,'replaceChildren');Object.defineProperty(Element.prototype,'replaceChildren',{value:undefined,configurable:true,writable:true});
 vi.resetModules();
 for(const routes of [await import('../../apps/legacy/routes/legacyRoutes/user'),await import('../../apps/modern/routes/legacyRoutes/user')]) {
  const paths=routes.LEGACY_USER_ROUTES.map(route=>route.path);
  expect(paths).not.toContain('community');expect(paths).not.toContain('request-media');expect(paths).not.toContain('reports');expect(paths).toContain('details');
 }
});
test('supported clients retain both custom routes',async()=>{
 vi.resetModules();
 for(const routes of [await import('../../apps/legacy/routes/legacyRoutes/user'),await import('../../apps/modern/routes/legacyRoutes/user')]) {
  const paths=routes.LEGACY_USER_ROUTES.map(route=>route.path);
  expect(paths).toContain('community');expect(paths).toContain('request-media');expect(paths).toContain('reports');
 }
});
