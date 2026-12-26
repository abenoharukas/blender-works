# Côte d’Azur · 蔚蓝海岸

[场景架构、树冠着色与美术参考](./ARCH.md)

在 blender-works 根目录运行 `npm exec -- vite cote_dazur --host 127.0.0.1 --port 8136`，访问 http://127.0.0.1:8136/ 。使用仓库现有的 Three.js 和 Vite。

默认进入 R32 单人计时赛。按住 W 或 ↑ 起步加速，S 或 ↓ 刹车，A / D 或左右键转向。V 切换追尾和右舵驾驶舱，M 静音，空格暂停或继续，R 重来。拖动画面可绕车调整追尾角度或在车内转头，双击回正。五挡自动换挡，擦碰路边减速。高速入急弯会自动收油并辅助制动，手动或辅助制动时四个圆形刹车灯亮起。引擎声由 Web Audio 实时合成。驾驶手感和传动参数按街机玩法调整。

车型使用仓库中的 [Nissan Skyline R32 GT-R (improved)](https://sketchfab.com/3d-models/nissan-skyline-r32-gt-r-improved-81b21ffb76854051923c5c6425c79d2d)，作者 Dan_man5000，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。沿用仓库的白色涂装、比例与车牌，在驾驶场景中添加仪表、方向盘和车轮动画。

[自动游览](http://127.0.0.1:8136/?tour) 保留原有相机。空格播放或暂停，V 切换视角，方向键移动。拖动环顾，双击复位。进度条按时间定位，两侧箭头跳转路段。页面隐藏时暂停计时。

全程 8.98 公里，连续播放 7 分 30 秒。约 1:35 进入山腰拱廊，[3:25 看到近海货轮](http://127.0.0.1:8136/?tour=205)，3:52 到达渔村码头，4:49 进入花田，6:31 到达灯塔路段。

- route.mjs 定义中心线、海拔和站点。按米采样三维弧长，弯道和村镇减速，归一化至 450 秒。
- coast.js 使用固定种子 993 构造山体、植被、建筑和船只。实例按 200 米区段分组以便视锥裁剪。
- main.js 负责晴天天空、水面、相机和游览控制。

货轮参考[海岸公路截图](https://www.geocities.ws/skwazza/screenie.jpg)中的商船轮廓，出现里程按原创路线的弯道视线安排。参考 [PC 版赛道介绍](https://strategywiki.org/wiki/Need_for_Speed%3A_Porsche_Unleashed/Tracks) 中的落日与渔港主题。[实机录像](https://www.youtube.com/watch?v=sFeEem4P8T0) 可供对照。未使用游戏地图或素材。

开发服务器默认显示试跑定位栏，构建版可用 `?test` 打开。拖动底部进度条或选择路段，车辆会在对应里程靠右停稳，按 W 继续。浏览器本地保存未完成的里程，重新打开后点「继续上次」恢复位置。中途起步单独计时，R 重置到起点并清除记录。
