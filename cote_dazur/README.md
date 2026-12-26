# Côte d’Azur · 蔚蓝海岸

在 blender-works 根目录运行 `npm exec -- vite cote_dazur --host 127.0.0.1 --port 8136`，访问 http://127.0.0.1:8136/ 。使用仓库现有的 Three.js 和 Vite。

默认从树林内的公路视角出发。空格播放或暂停，V 切换视角，方向键移动。拖动环顾，双击复位。进度条按时间定位，两侧箭头跳转路段。页面隐藏时暂停计时。

全程 8.98 公里，连续播放 7 分 30 秒。约 1:35 进入山腰拱廊，3:52 到达渡轮码头路段，4:49 进入花田，6:31 到达灯塔路段。

- route.mjs 定义中心线、海拔和站点。按米采样三维弧长，弯道和村镇减速，归一化至 450 秒。
- coast.js 使用固定种子 993 构造山体、植被、建筑和船只。实例按 200 米区段分组以便视锥裁剪。
- main.js 负责日落、水面、相机和游览控制。

这是原创的沿线游览场景，无驾驶模拟。参考 [PC 版赛道介绍](https://strategywiki.org/wiki/Need_for_Speed%3A_Porsche_Unleashed/Tracks) 中的落日与渔港主题。[实机录像](https://www.youtube.com/watch?v=sFeEem4P8T0) 可供对照。未使用游戏地图或素材。
