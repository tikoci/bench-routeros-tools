# The loopback comes from redistribution through a filter, and BFD watches the neighbors.
/routing/filter/rule/add chain=ospf-out rule="if (dst == 10.255.0.1/32) { accept }"
/routing/bfd/configuration/add interfaces=ether2,ether3
/routing/ospf/instance/add name=ospf1 router-id=10.255.0.1 redistribute=connected out-filter-chain=ospf-out
/routing/ospf/area/add name=backbone instance=ospf1 area-id=0.0.0.0
/routing/ospf/interface-template/add area=backbone interfaces=ether2,ether3 type=ptp use-bfd=yes
