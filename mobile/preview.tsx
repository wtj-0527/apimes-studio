import {createRoot} from 'react-dom/client'
import {Text,View} from 'react-native'
import {HomeComputerChromeProvider,HomeComputerStrip,HomeFleetSummary,HomeRouteButton} from './src/home/scope/HomeComputerChrome'
import {MobileHomeBotStrip} from './src/home/bots/MobileHomeBotStrip'
import {MobileHomeFeedAskRow} from './src/home/MobileHomeFeedAskRow'
import {MobileHomeSectionHeading as Heading} from './src/home/MobileHomeSectionHeading'
import {MobileBotRowView} from './src/bots/MobileBotHomeRow'
import {ListRow} from './src/components/list/ListRow'
import {ListGroup} from './src/components/list/ListGroup'
import {Settings,Monitor,Laptop,ChartColumn,CircleArrowUp,Bot,Clock,Network,Users} from './src/components/icons/app-icons'
import {applyMobileColorScheme,getMobilePalette,spacing,type} from './src/theme/mobile-theme'
const current=window.mode==='current'
applyMobileColorScheme(window.mode==='dark'?'dark':'light')
const c=getMobilePalette(), noop=()=>{}, hosts=[{id:'a',title:'工作室'},{id:'b',title:'随身电脑'}]
const rows=['小鹿','阿蓝','小麦','团子','可可'].map((title,i)=>({title,key:title,avatar:['🦌','🐳','🌾','🐼','🐻'][i],state:['ask','ask','new','idle','idle'][i],ask:['要把周报导出为 PDF 吗？','请确认首页的两套配色','整理好了 8 条反馈','已完成文案校对','图片已归档'][i],age:['刚刚','5 分钟','12 分钟','半小时','昨天'][i]}))
const row={flexDirection:'row',alignItems:'center',justifyContent:'space-between'}
const computers=<><Heading first={current} title="电脑" count={2} aside="添加电脑" onAsidePress={noop}/>
<ListGroup><ListRow leading={<Monitor size={21} color={c.textPrimary}/>} title="工作室" subtitle="已连接 · 直连" onPress={noop}/><ListRow leading={<Laptop size={21} color={c.textPrimary}/>} title="随身电脑" subtitle="已连接 · 中继" onPress={noop}/></ListGroup>
</>
createRoot(document.getElementById('root')!).render(<HomeComputerChromeProvider value={{hosts,hostStates:{a:'connected',b:'connected'},scope:{hostId:null},routes:{a:'direct',b:'relay'},needsYouByHost:{a:1,b:1}}}>
<View style={{backgroundColor:c.groupedPage,height:874,paddingTop:spacing.lg}}>
<View style={{...row,paddingHorizontal:spacing.lg}}><HomeFleetSummary/><View style={{flex:1}}/><View style={{marginRight:spacing.md}}><HomeRouteButton/></View><Settings size={23} color={c.textPrimary}/></View>
<View style={{marginVertical:spacing.lg}}><HomeComputerStrip/></View>
{!current&&<MobileHomeBotStrip rows={rows} askingBotIds={new Set()} placeholders={0} onOpen={noop}/>}
<View style={{paddingHorizontal:spacing.lg}}>
{current&&computers}<Heading first={!current} title={current?'助手':'待回复'} count={current?5:2} aside="查看全部" onAsidePress={noop}/>
<ListGroup>{rows.slice(0,current?3:2).map((r,i)=>current?<MobileBotRowView key={r.key} title={r.title} avatar={<Text style={{fontSize:28}}>{r.avatar}</Text>} preview={r.ask} age={r.age} asking={i<2} unread={i<3} onPress={noop}/>:<MobileHomeFeedAskRow key={r.key} title={r.title} ask={r.ask} age={r.age} more={0} leading={<Text style={{fontSize:22}}>{r.avatar}</Text>} onPress={noop}/>)}</ListGroup>
{!current&&computers}
{!current&&<><Heading title="连接与更新"/>
<ListGroup><ListRow title="连接统计" leading={<ChartColumn size={21} color={c.textPrimary}/>} onPress={noop}/><ListRow title="更新电脑" leading={<CircleArrowUp size={21} color={c.textPrimary}/>} onPress={noop}/></ListGroup></>}
</View>{current&&<View style={{paddingHorizontal:spacing.lg}}><Heading title="任务"/><ListGroup><ListRow title="检查发布文档" subtitle="工作室 · 今天" leading={<Clock size={20} color={c.textPrimary}/>}/></ListGroup></View>}<View style={{flex:1}}/><View style={{...row,padding:spacing.lg,backgroundColor:c.bgPanel}}>{[Network,Bot,Users,Clock,Monitor].map((Icon,i)=><View key={i} style={{alignItems:'center',gap:4}}><Icon size={22} color={i?c.textSecondary:c.textPrimary}/><Text style={{color:i?c.textSecondary:c.textPrimary,fontSize:12}}>{['首页','助手','会话','自动化','电脑'][i]}</Text></View>)}</View>
</View></HomeComputerChromeProvider>)
