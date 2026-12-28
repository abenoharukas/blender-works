# 阿倍野 Harukas 建模参考

01 至 05 是本次提供的原图，依次为办公平面、减振器布置、功能剖面、侧立面和幕墙照片。

[官方办公图册](https://www.abenoharukas-300.jp/office/images/abenoharukas_office.pdf) 存为 office.pdf。office-07.png 为 PDF 第 7 页，标注北侧约 78 m、南侧约 57 m，出租进深分别为 19 m 和 17 m。模型以此布置北四南三的示意分区。office-12.png 与 office-13.png 是功能分布、16 层花园与观景中庭的参考页。

[竹中工务店设计说明](https://www.takenaka.co.jp/takenaka_e/abeno/design/de-01.html) 与[体量推演](https://www.takenaka.co.jp/takenaka_e/abeno/design/de-02.html) 可用于核对整体构思。结构图另见 ../images/harukas_truss_void_structure_fig4.png 与 ../images/harukas_truss_floors_fig7.png。

独立重建版共用办公层的侧墙控制点，按分段标高生成各层。参见[定尺依据与建模范围](../rebuild/README.md)。图 02 用于估算酒店轮廓，未模拟减振设备。

## 第二批原图与模型对照

[打开局部对照页](compare.html) · 右列使用本地生成的街景图。左右方向均按照片画面描述。

| 原图 | 核对内容 |
|---|---|
| [06](06-lift.png) | 电梯区转角、凹入的连接面与旁侧水平挑板 |
| [07](07-aerial.png) | 反向航拍，低层横向体量与塔楼的关系 |
| [08](08-marked.png) / [09](09-elevation.png) | 红框标注及无标注的同角度照片，定位三个重点区域 |
| [10](10-skyline.png) | 低翼和塔楼比例示意 |
| [11](11-crown.png) | 上部竖带、横向桁架、观景层与顶部透空构架 |
| [12](12-program.png) / [13](13-yards.png) | 功能分布、垂直交通与施工分区，临时施工平台不能直接用作永久外墙 |
| [14](03-section.png) / [15](15-outrigger.png) | 剖面和错层桁架，14 与 03 共用同一原图 |

## 塔冠、竖向桁架与背面

- [16 塔冠近景](16-crown-detail.png) 左端窄带与上部桁架层连成倒 L。对应模型 [crown](../out/rebuild/crown.png)。透光效果按照片拟合，无法从照片单独判断玻璃配方。
- [18 航拍红框](18-west-braces.png) 与 [19 结构示意](19-shaft-diagram.png) 用于核对上下两段竖向三角桁架和错层连接。参看 [西侧](../out/rebuild/west_brace.png) 和 [东侧](../out/rebuild/east_brace.png)。
- [20 背面仰视](20-rear-base.png) 用于核对百货高位百叶、转角和水平挑檐。参看 [背面](../out/rebuild/rear.png)。

底部对齐参考 [19 结构示意](19-shaft-diagram.png)。核对 [西侧钢架](../out/rebuild/steel_west.png) 和 [东侧钢架](../out/rebuild/steel_east.png) 时，按两端落地、中间跨接的关系读图。正投影视图裁去远侧钢架，避免前后两排斜撑重叠。

[22 背面航拍](22-rear-aerial.png) 用于核对后侧底座的梯形平面和转角百叶。参见 [屋顶俯视](../out/rebuild/rear_plan.png) 和 [背面斜视](../out/rebuild/rear_aerial.png)。
