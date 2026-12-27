# One template by network, with the default type: slower to converge, as good afterwards.
/routing/ospf/instance/add name=default router-id=10.255.0.1
/routing/ospf/area/add name=backbone instance=default
/routing/ospf/interface-template/add area=backbone networks=10.0.12.0/24,10.0.13.0/24,10.0.23.0/24,10.255.0.0/24
