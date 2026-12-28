# Abeno Harukas

从空场景生成，仅共用仓库的材质库。模型单位为米，图面向右为 X 正向、向上为 Y 正向，图纸北针与图面纵轴的偏角未作地理配准。渲染图名的方位按图面坐标。

## 定尺依据

- [近铁办公图册，第 7 页](https://www.abenoharukas-300.jp/office/images/abenoharukas_office.pdf#page=7) 的裁图在 [office-detail.png](refs/office-detail.png)。北沿 692 像素对应约 78 m，南侧 57 m 标注只覆盖出租区。沿南面外墙取 u=110 到 726，折算约 69.43 m。北、南出租区进深采用图上的 19 m 和 17 m，中央带按图面比例估为 16.8 m。各区划线和服务空间取图面坐标，七个出租区的面积差值由 `measure.py` 输出至 `/tmp/blender-works/abeno_harukas/dimensions.csv`。
- [日本建筑结构技术者协会](https://jsca.or.jp/award/894/) 给出塔馆建筑面积约 6100 平方米。模型按 [06 近景](refs/06-lift.png)、[07 航拍](refs/07-aerial.png) 和 [09 全景](refs/09-elevation.png) 分开描绘商场、电梯区和格栅。首层外环约 6115 平方米，进深 86 m。13 至 15 层格栅一端比下方格栅多挑出 12 m。电梯区约 18 × 23 m，延续至 23 层楼面，在西侧形成 7 m 宽的凹槽。16 层花园仅占电梯区东侧，南边另有窄屋面。以上为照片拟合，面积接近不代表边界已实测。
- 根据 [航拍 17](refs/aerial-17.jpg)、[酒店平面](refs/02-dampers.png) 和办公图北针，当前按退台朝图面北侧建模。酒店与办公共用 69.43 m 的南直边，北斜边连接办公轮廓两个折点。酒店西端深约 21.23 m，东端约 31.91 m。街景从图面西北看向东南。对照 [11 塔冠](refs/11-crown.png)，酒店正面东端按九个幕墙模数布置透光玻璃、内侧百叶和斜撑，56 至 57 层有横向格栅，296 至 300 m 只留顶部框架。材料、设备用途和透空范围均为推定。
- [竹中项目概念](https://www.takenaka.co.jp/takenaka_e/abeno/design/de-01.html)、[结构论文图 4 至图 9](https://civil808.com/sites/default/files/performance_based_design_of_300.pdf) 和 [造园设计方说明](https://www.s-onsite.com/works/002000.html) 用于对照桁架、挑空与 16、38、58 楼露台。58F 和 60F 参考[观景平台项目资料](https://www.wood-deck.net/brand/10wood-deck-view/Kokyo/kansai/harukas300/) 取 278 和 288 m。顶框上缘 300 m。16F 和 38F 暂取 80 和 190 m，其余标高依 geometry.py 的锚点分段插值。57F 为桁架内缩楼板。
- 范围限塔馆地上建筑。未重建站场、地下室、Wing 馆、实际机电或减振装置。商铺陈列、钢构截面、机房、园林与玻璃颜色均为示意。各层 CSV 面积取楼板外环，未扣除中庭。平面图以楼面上方约 2 m 剖切，截面填色仅用于出图。

## 局部构造推定

- [16–20 参考图](refs/README.md) 中的倒 L 用同一透光材质连接酒店端部和 56–57 层横带。EEVEE 预览采用偏蓝透光，Cycles 保留全透射。玻璃后有独立构件。
- 办公层东侧设备间和轿厢内移 3.15 m 给竖撑留出空间。两个侧面用各自横桁架的一跨布置人字撑，在错层横桁架处断开。15 层主桁架与 37 层共用办公轮廓，底部东西两侧各取首尾两跨落地。百货悬挑格栅另设支撑。构件和井道为外观示意。
- 后侧 13–15 层局部增加包角百叶和上下盖板，后挑由西端 2.35 m 渐收至东端约 1.06 m，侧向挑出 1.55 m。尺寸和楼层按照片推定，外屏不计入楼板面积。

- [背面航拍 22](refs/22-rear-aerial.png) 用于估计底座水平截面的收放。1–15 层从办公平面两侧折点向后展开，西侧取 5°、东侧取 2.5°，后沿宽约 73.73 m。两侧角度是视觉估值。主楼结构轴线保持原位，16 层后侧屋面补齐两侧楔形区域。

## 从仓库根目录生成

```sh
blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/build.py
blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/measure.py
```

第一条命令后可加 `-- street axon plan24` 选择视图，加 `-- --no-render`（或单独 `--`）可仅保存模型。模型输出在 `abeno_harukas/out/abeno_harukas.blend`，检视渲染图与 `dimensions.csv` 输出在 `/tmp/blender-works/abeno_harukas/`。第二条命令复读保存的场景，检查图纸尺寸、分区面积、天井开口、逐层标高和主相机投影。

局部复查可用 `-- steel_west steel_east base_west base_east street lift crown rear rear_aerial rear_plan west_brace east_brace terraces west plan1 plan14 plan18 plan24 plan45`。验证脚本检查井道开口、悬挑端部、16、23、38 层的楼板与屋面拼合、酒店竖带及顶框高度。
