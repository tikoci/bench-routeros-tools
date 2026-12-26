# r1's loopback is in an area of its own; the others learn a summary, not a /32.
/routing/ospf/instance/add name=ospf1 router-id=10.255.0.1
/routing/ospf/area/add name=backbone instance=ospf1 area-id=0.0.0.0
/routing/ospf/interface-template/add area=backbone interfaces=ether2,ether3 type=ptp
/routing/ospf/area/add name=loopbacks instance=ospf1 area-id=0.0.0.1
/routing/ospf/area/range/add area=loopbacks prefix=10.255.0.0/31
/routing/ospf/interface-template/add area=loopbacks interfaces=lo0 passive
