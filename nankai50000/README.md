# 南海 50000 系 · rapi:t

打开 `out/nankai50000.blend` 默认看到斜前方近景（cab），profile 为驾驶舱侧视。球面驾驶舱（Cab globe）、中央楔形板（Central keel）和银色饰条（Silver centre rib）可分别选取。以轨顶为 Z=0，沿 +Y 从关西机场端到难波端，全列长 125.5 m。每辆车由独立集合和 Car 1 至 Car 6 空物体组织，移动空物体可整体移动对应车厢。Studio 集合包含轨道、地面、灯光和相机。

在仓库根目录运行以下命令，生成模型和十三张检查图，再验证已保存的文件。

```sh
blender --background --factory-startup --python-exit-code 1 --python nankai50000/build.py
blender --background --factory-startup --python-exit-code 1 --python nankai50000/verify.py
```

构建命令末尾可加 `-- bogie pan blade flank windows driver aisle cab profile hero front side train` 的任意视角子集。只加 `--` 跳过渲染。图片输出到 `/tmp/blender-works/nankai50000/`。重建会覆盖同名模型，手工编辑请另存。

用 Cycles 渲染查看玻璃，实体视图不显示透明效果。blade 查看银色刀饰与风挡之间的空隙，flank 查看两侧灯座与车身的过渡，windows 从侧面看客窗，driver 查看驾驶室小侧窗和仪表台，aisle 查看普通车过道。单层玻璃使用菲涅耳反射和直通透射，未模拟夹层厚度。

客室按每排窗布置普通座 2+2、超级座 2+1，座位排布为透窗观察的近似布局，座位总数未按实车定员校正。驾驶台、隔墙和行李架为简化造型，未制作开门机构。两端共用车头造型与灯色。车底设备简化。验证宽度按车体外壳计算，不计窗框、扶手等凸出件。尺寸来源和估算范围见 [refs](refs/README.md)。

bogie 查看首车转向架。2、4、5 号车另有简化牵引电机和齿轮箱。pan 查看 2 号车前端的受电弓。四架受电弓均为静态升起姿态，未绑定升降机构。
