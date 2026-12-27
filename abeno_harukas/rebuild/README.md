# Harukas | 独立重建

从空场景生成，仅共用仓库的材质库。模型单位为米，图面向右为 X 正向、向上为 Y 正向，图纸北针与图面纵轴的偏角未作地理配准。渲染图名的方位按图面坐标。

## 定尺依据

- [近铁办公图册，第 7 页](https://www.abenoharukas-300.jp/office/images/abenoharukas_office.pdf#page=7) 的裁图在 [office-detail.png](../refs/office-detail.png)。北沿 692 像素对应约 78 m，南侧 57 m 标注只覆盖出租区。沿南面外墙取 u=110 到 726，折算约 69.43 m。北、南出租区进深采用图上的 19 m 和 17 m，中央带按图面比例估为 16.8 m。各区划线和服务空间取图面坐标，七个出租区的面积差值见 [dimensions.csv](../out/rebuild/dimensions.csv)。
- [日本建筑结构技术者协会](https://jsca.or.jp/award/894/) 给出塔馆建筑面积约 6100 平方米。低层进深按 [剖面](../refs/03-section.png) 上约 136 比 478 乘 300 m 估为 86 m。六点外轮廓由办公层两侧直边向南延伸，面积约 6094 平方米。百货导览图只供辨认塔馆与 Wing 馆，不再据此切出缺口。
- 结合 [航拍 09](../refs/aerial-09.jpg)、[航拍 17](../refs/aerial-17.jpg)、[近铁转角](../refs/kintetsu-corner.jpg) 和 [酒店平面](../refs/02-dampers.png)，酒店共用办公层北沿与两侧斜边，西侧进深约 31.57 m，东侧约 20.89 m。南侧斜面连接两条侧墙的折点。16F、38F 花园各由四个墙角围成，只在三条外露边设栏杆。对位为照片推算，照片来源为 [大阪空撮](https://bb-building.net/sky/aerial/img01/17.jpg) 和 [近铁百货](https://www.d-kintetsu.co.jp/corporate/ir/upload_file/m009-m009_06/8244_2025030610560704_Jf00101_.jpg)。
- [竹中项目概念](https://www.takenaka.co.jp/takenaka_e/abeno/design/de-01.html)、[结构论文图 4 至图 9](https://civil808.com/sites/default/files/performance_based_design_of_300.pdf) 和 [造园设计方说明](https://www.s-onsite.com/works/002000.html) 用于对照桁架、挑空与 16、38、58 楼露台。58F 和 60F 参考[观景平台项目资料](https://www.wood-deck.net/brand/10wood-deck-view/Kokyo/kansai/harukas300/) 取 278 和 288 m。顶框上缘 300 m。16F 和 38F 暂取 80 和 190 m，其余标高依 geometry.py 的锚点分段插值。57F 为桁架内缩楼板。
- 范围限塔馆地上建筑。未重建站场、地下室、Wing 馆、实际机电或减振装置。商铺陈列、钢构截面、机房、园林与玻璃颜色均为示意。各层 CSV 面积取楼板外环，未扣除中庭。平面图以楼面上方约 2 m 剖切，截面填色仅用于出图。

## 从仓库根目录生成

```sh
blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/rebuild/build.py
blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/rebuild/measure.py
```

第一条命令后可加 `-- street axon plan24` 选择视图。输出在 [out/rebuild](../out/rebuild/)。第二条命令复读保存的场景，检查图纸尺寸、分区面积、天井开口、逐层标高和主相机投影。

转角复查可用 `-- podium_ne terraces corner_ne corner_nw corner_se corner_sw east west`。复读时同时核对两处退台的玻璃顶点、露台与楼板外环面积。
