import { ruleAnalyzer, type Feedback } from './analysis.ts';

const samples = [
  '摄像头每天凌晨都会掉线，早上打开 App 一直显示离线。',
  'The camera goes offline all night even with a strong Wi-Fi signal.',
  '更换路由器后完全无法配网，重复扫码还是提示失败。',
  'Motion alerts arrive too late for me to see who was at the door.',
  '风吹树叶也会触发误报，一晚上收到了几十条通知。',
  'Night vision is blurry and I cannot see faces clearly.',
  '更新固件后电池耗电明显加快，两天就要充电一次。',
  'Playback is smooth and the SD card recordings are easy to find.',
  '登录账号后应用闪退，重新安装也没有解决。',
  'I missed motion at the front door while a courier was there.',
  '白天画质清晰，放大以后也能看清门口的包裹。',
  'The app crashed when I added a second family account.',
  '阳台 Wi-Fi 信号不错，但摄像头隔几小时就断线。',
  'Battery life is great. It lasted a month at the back door.',
  '检测到有人经过却没提醒，这次漏报让我没收到包裹。',
  'The camera won\'t pair after I switch to a new router.',
  '插入存储卡后提示失败，录像无法保存。',
  'I wish the app had a dark mode for checking the camera at night.',
  '夜视模式下画面模糊，走廊另一端看不清。',
  'The battery is draining after the latest update.',
  '移动侦测范围设置好用，只关注门口区域。',
  'Connection stays stable on my Wi-Fi, even in the garden.',
  '昨天的录像丢失，回放时整段时间显示空白。',
  'A branch caused a false alarm every time it moved.',
  '希望夜视支持手动切换，方便我对比不同光线的画质。',
  'I can’t replay yesterday’s event from the SD card; playback fails.',
  '摄像头充电时异常过热，需要拔掉电源才能降温。',
  'I would like an optional wall mount for the hallway.',
  '偶尔进门才收到通知，感觉有一点通知延迟。',
  'The account share worked well for the whole family.',
];

export function demoFeedback(): Feedback[] {
  return samples.map((text, i) => ({
    id: `demo-${i + 1}`, text, source: '虚构样例', reviewed: false,
    ...ruleAnalyzer.analyze(text),
  }));
}
