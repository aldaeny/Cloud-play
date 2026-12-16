import {useEffect,useState} from 'react';
import {useRouter} from 'next/router';
import Link from 'next/link';
import type {GetStaticPaths,GetStaticProps} from 'next';
import SectionLayout,{type Language} from '../src/components/layout/SectionLayout';
import OpenMovies from '../src/components/movies/OpenMovies';
import ArchiveLibrary from '../src/components/movies/ArchiveLibrary';
import LiveTv from '../src/components/iptv/LiveTv';
import PrivatePlayer from '../src/components/iptv/PrivatePlayer';
import {getPublicChannels,type PublicChannel} from '../src/server/public-tv';
import {PUBLIC_FILMS} from '../src/server/public-films';
import SettingsCards from '../src/components/settings/SettingsCards';
import SearchField from '../src/components/search/SearchField';
import AccountPanel from '../src/components/account/AccountPanel';
import Icon from '../src/components/icons/Icon';
type Section='exclusive'|'latest'|'about'|'movies'|'series'|'tv-sources'|'favorites'|'continue'|'search'|'settings'|'login';
const titles:Record<Section,{ar:string;en:string}>={exclusive:{ar:'الحصريات',en:'Exclusives'},latest:{ar:'الأفلام الحديثة',en:'New films'},about:{ar:'عن المنصة',en:'About the platform'},movies:{ar:'الأفلام',en:'Movies'},series:{ar:'المسلسلات',en:'Series'},'tv-sources':{ar:'مصادر التلفزيون',en:'TV sources'},favorites:{ar:'المفضلة',en:'Favorites'},continue:{ar:'متابعة المشاهدة',en:'Continue watching'},search:{ar:'البحث',en:'Search'},settings:{ar:'الإعدادات',en:'Settings'},login:{ar:'تسجيل الدخول',en:'Sign in'}};
export const getStaticPaths:GetStaticPaths=async()=>({paths:Object.keys(titles).map(section=>({params:{section}})),fallback:false});
export const getStaticProps:GetStaticProps=async ctx=>{const section=ctx.params?.section;
 // The public live list is static curated data: render it into the HTML so the
 // channels are visible immediately and indexable, with no loading round-trip.
 // The search page carries it too, so a film search also matches channels.
 return {props:{section,channelCount:getPublicChannels().length,...(section==='tv-sources'||section==='search'?{channels:getPublicChannels()}:{})}};
};

export default function Section({section,channels,channelCount}:{section:Section;channels?:PublicChannel[];channelCount:number}){const [query,setQuery]=useState('');const router=useRouter();useEffect(()=>{if(section==='search'&&typeof router.query.q==='string'){const q=router.query.q.slice(0,200);Promise.resolve().then(()=>setQuery(q))}},[section,router.query.q]);return <SectionLayout title={titles[section]} noIndex={['favorites','continue','search','settings','login'].includes(section)}>{language=>{
 const ar=language==='ar';
 if(section==='exclusive'||section==='latest')return <div className="section-empty" role="status"><h2>{section==='exclusive'?(ar?'لا توجد أعمال حصرية مؤكدة حالياً':'No confirmed exclusives yet'):(ar?'لا توجد أفلام حديثة مرخّصة حالياً':'No recently released licensed films yet')}</h2><p>{ar?'ستظهر الأعمال هنا بعد توفير المحتوى المرخّص والتحقق منه.':'Titles will appear here once licensed content is available and verified.'}</p><Link href="/movies">{ar?'تصفّح الأفلام المتاحة':'Browse available films'}<Icon name="arrow" size={14}/></Link></div>;
 if(section==='about')return <div className="section-empty platform-details"><h2>{ar?'كلاود بلاي العراق':'Cloud Play Iraq'}</h2><p>{ar?`التصفح مجاني؛ تشغيل البث المحمي يتطلب تسجيل الدخول وموافقة المصدر والحقوق. تضم ${PUBLIC_FILMS.length} فيلماً كاملاً من الملك العام وأعمالاً مرخّصة بحرية تُشغّل من Internet Archive، و${channelCount} قناة بث مباشر يبثّها أصحابها رسمياً. أنشئ حساباً مجانياً فقط إن أردت حفظ مفضلتك وتقدم المشاهدة عبر أجهزتك.`:`Browsing is free; protected Live playback requires sign-in and source and rights approval. It carries ${PUBLIC_FILMS.length} full public-domain and openly licensed features played from Internet Archive, plus ${channelCount} live channels the broadcasters publish themselves. Create a free account only if you want your favorites and watch progress synced across devices.`}</p><p>{ar?'لا توجد اشتراكات أو مدفوعات. القنوات المعروضة تُبثّ من سيرفرات أصحابها ومتاحة مجاناً للعموم.':'There are no subscriptions or payments. The channels are streamed from their owners\' own servers.'}</p><p>{ar?'في البث المباشر مصدران: «قنوات منتقاة» تحقّقنا من كل واحدة منها يدوياً، و«الدليل العالمي» من مشروع iptv-org المفتوح الذي يجمعه المجتمع. يضم آلاف القنوات مع بحث وتصفية بالدولة والتصنيف. الدليل العالمي لم نتحقق من كل قناة فيه، فبعضها قد لا يعمل في منطقتك.':'Live TV has two sources. "Curated channels" are each hand-verified by us. The "World directory" comes from the open, community-maintained iptv-org project and lists thousands of channels, with search and country and category filters. We have not verified every channel in the world directory, so some may not work in your region.'}</p><Link href="/live">{ar?'شاهد البث المباشر':'Watch live TV'}<Icon name="arrow" size={14}/></Link></div>;
 if(section==='tv-sources')return <LiveTv language={language} initialChannels={channels}/>;
 if(section==='series')return <PrivatePlayer language={language} initialKind="series"/>;
 if(section==='movies')return <>
   <OpenMovies key="movies" language={language} query={query} initialFilter="all"/>
   <ArchiveLibrary language={language}/>
   <Link href="/library" className="live-button">{ar?'مكتبة الأفلام الكاملة من Internet Archive ←':'Full film library from Internet Archive'}</Link>
   <details className="cp-operator-drawer">
     <summary>
       <span className="cp-operator-drawer__title">{ar?'مكتبة المشغّل (Xtream)':'Operator library (Xtream)'}</span>
       <span className="cp-operator-drawer__hint">{ar?'لأصحاب قوائم التشغيل الخاصة. أفلام ومسلسلات من مزوّد الاشتراك.':'For private playlists. Subscription films and series from the provider.'}</span>
     </summary>
     <div className="cp-operator-drawer__body"><PrivatePlayer language={language} initialKind="movie"/></div>
   </details>
 </>;
 if(section==='login')return <AccountPanel language={language}/>;
 if(section==='settings')return <SettingsCards language={language}/>;
 return <>{section==='search'&&<div className="section-search-wrap"><SearchField value={query} onChange={setQuery} onClear={()=>setQuery('')} placeholder={ar?'ابحث في الأفلام والقنوات...':'Search films and channels...'} label={ar?'ابحث في الأفلام والقنوات':'Search films and channels'} autoFocus/></div>}
 {section==='search'&&(()=>{
   const needle=query.trim().toLowerCase();
   // The page's own promise: a search here answers with films AND channels.
   const matched=(channels??[]).filter(channel=>{
     if(needle.length<2)return false;
     return `${channel.nameAr} ${channel.nameEn} ${channel.broadcaster} ${channel.country}`.toLowerCase().includes(needle);
   });
   if(!matched.length)return null;
   return <section className="section-channels" aria-label={ar?'القنوات المطابقة':'Matching channels'}>
     <h2>{ar?`قنوات مطابقة (${matched.length})`:`Matching channels (${matched.length})`}</h2>
     <ul className="section-channels__list">
       {matched.map(channel=>(
         <li key={channel.id}>
           <Link href={`/live/${channel.id}`} className="section-channels__row">
             <span className="section-channels__badge">{ar?'مباشر':'LIVE'}</span>
             <strong>{ar?channel.nameAr:channel.nameEn}</strong>
             <small>{channel.broadcaster}</small>
             <Icon name="arrow" size={14}/>
           </Link>
         </li>
       ))}
     </ul>
   </section>;
 })()}
 <OpenMovies key={section} language={language} query={query} initialFilter={section==='favorites'?'favorites':section==='continue'?'continue':'all'}/></>;
 }}</SectionLayout>}
