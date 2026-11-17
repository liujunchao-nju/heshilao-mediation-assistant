# -*- coding: utf-8 -*-
import re
from collections import Counter
p = r"D:\workbuddy\2026-11-05-13-55-10\苏法杯_和事佬\demo\data\_causes.txt"
rows = []
for line in open(p, encoding='utf-8'):
    n, c = line.rstrip('\n').split('\t', 1)
    rows.append((int(n), c))
KEY = ['相邻','物业','赡养','抚养','扶养','离婚','继承','劳动','借贷','买卖','租赁','消费','侵权','人身损害','服务合同','承揽','装修','医疗','教育','供水','供用','宅基地','土地承包','所有权','共有','居间','保管','修理']
hit = [(n,c) for n,c in rows if any(k in c for k in KEY)]
hit.sort(key=lambda x:-x[0])
print('civil-related causes:', len(hit), 'total cases:', sum(n for n,_ in hit))
for n,c in hit[:60]:
    print(n, c)
