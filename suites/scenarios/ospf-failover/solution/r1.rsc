/routing/ospf/instance/add name=ospf1 router-id=10.255.0.1
/routing/ospf/area/add name=backbone instance=ospf1 area-id=0.0.0.0
/routing/ospf/interface-template/add area=backbone interfaces=ether2,ether3 type=ptp
/routing/ospf/interface-template/add area=backbone interfaces=lo0 passive
