/ip/dhcp-client/set [find interface=ether1] add-default-route=no
/interface/list/add name=LAN
/interface/list/member/add list=LAN interface=ether4
/interface/list/member/add list=LAN interface=ether5
/ip/address/add address=192.0.2.2/30 interface=ether2 comment="ISP 1"
/ip/address/add address=198.51.100.2/30 interface=ether3 comment="ISP 2"
/ip/address/add address=192.168.10.1/24 interface=ether4 comment=staff
/ip/address/add address=192.168.20.1/24 interface=ether5 comment=guests
/ip/route/add dst-address=0.0.0.0/0 gateway=192.0.2.1 comment="ISP 1"
/ip/firewall/filter/add chain=input action=accept in-interface=ether1 comment=management
/ip/firewall/filter/add chain=input action=accept connection-state=established,related,untracked comment="accept established, related, untracked"
/ip/firewall/filter/add chain=input action=drop connection-state=invalid comment="drop invalid"
/ip/firewall/filter/add chain=input action=accept protocol=icmp comment="accept ICMP"
/ip/firewall/filter/add chain=input action=drop in-interface-list=!LAN comment="drop all not coming from LAN"
/ip/firewall/filter/add chain=forward action=accept connection-state=established,related,untracked comment="accept established, related, untracked"
/ip/firewall/filter/add chain=forward action=drop connection-state=invalid comment="drop invalid"
/ip/firewall/filter/add chain=forward action=drop connection-state=new in-interface-list=!LAN comment="drop all not coming from LAN"
/ip/firewall/nat/add chain=srcnat action=masquerade out-interface=ether2 comment="ISP 1"
