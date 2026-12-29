# FLP Be 4/12 · Mandarinli（瑞士卢加诺—蓬泰特雷萨铁路）

打开 `out/flp_be412.blend` 默认看到斜前方车头近景（`cab`），可直观看到 FLP 标志性的橙白涂装与前脸笑脸造型。以米轨轨顶为 `Z = 0`，沿 `+Y` 从卢加诺（Lugano）端到蓬泰特雷萨（Ponte Tresa）端，含 GFV 车钩全列长 **58.020 m**、车宽 **2.650 m**。三节车厢由独立集合和 `Car 1` 至 `Car 3` 空物体组织，移动空物体可整体移动对应车厢。`Studio` 集合包含 1000 mm 米轨轨道、枕木道床、地面、灯光和相机。

在仓库根目录运行以下命令，生成模型和十一张检查图，再验证已保存的文件：

```sh
blender --background --factory-startup --python-exit-code 1 --python flp_be412/build.py
blender --background --factory-startup --python-exit-code 1 --python flp_be412/verify.py
```

构建命令末尾可加 `-- cab front profile hero side middle bogie pan windows aisle train` 的任意视角子集；只加 `--` 跳过渲染。检查图输出到 `/tmp/blender-works/flp_be412/`。重建会覆盖同名模型，手工编辑请另存。

用 Cycles 渲染查看玻璃，实体视图不显示透明效果。`front` 和 `cab` 查看前脸笑脸、三盏车灯、GFV 车钩及行先牌（1 号车 `LUGANO`、3 号车 `PONTE TRESA`）；`middle` 查看 2002 年 Stadler 低地板中间车下沉地板与全景高窗；`bogie` 查看 1 号车米轨动力转向架（含牵引电机与齿轮箱）；`pan` 查看 1 号车单臂受电弓；`windows` 和 `aisle` 查看客室透窗与 2+2 座椅。

单层玻璃采用菲涅耳反射和直通透射，客室与驾驶室为透窗观察用的简化布局。尺寸来源与照片估算范围见 [refs](refs/README.md)。
