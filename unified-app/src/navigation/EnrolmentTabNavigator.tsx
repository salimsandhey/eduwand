import { useState } from "react";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { EnrolmentTabParamList } from "./types";
import { HomeScreen } from "../screens/shared/HomeScreen";
import { EnquiryListScreen } from "../screens/enrolment/EnquiryListScreen";
import { EnrolmentAnalyticsScreen } from "../screens/enrolment/EnrolmentAnalyticsScreen";
import { MoreStackNavigator } from "./MoreStackNavigator";
import { FloatingTabBar } from "./FloatingTabBar";
import { AiAssistChatModal } from "../components/AiAssistChatModal";
import { decorativeAssets } from "../theme/decorativeAssets";
import { TabBarScrollProvider } from "./TabBarScrollContext";

const Tab = createBottomTabNavigator<EnrolmentTabParamList>();

const ICONS: Record<Exclude<keyof EnrolmentTabParamList, "Tasks">, keyof typeof Ionicons.glyphMap> = {
  Home: "today-outline",
  Enquiries: "people-outline",
  Analytics: "bar-chart-outline",
  More: "ellipsis-horizontal-outline",
};

export function EnrolmentTabNavigator() {
  const [showAiAssist, setShowAiAssist] = useState(false);

  return (
    <TabBarScrollProvider>
      <Tab.Navigator
        tabBar={(props) => (
          <FloatingTabBar
            {...props}
            icons={ICONS}
            aiAssistIcon={decorativeAssets.aiButtonIcon}
            onAiAssistPress={() => setShowAiAssist(true)}
            centerAction={{
              label: "Add",
              icon: "add",
              accessibilityLabel: "New enquiry",
              onPress: () => props.navigation.navigate("NewEnquiryForm"),
            }}
          />
        )}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarHideOnKeyboard: true,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name={ICONS[route.name as keyof typeof ICONS]} size={size} color={color} />
          ),
        })}
      >
        {/* Home = the shared app home: greeting, calendar, then today's calls and visits. */}
        <Tab.Screen name="Home" component={HomeScreen} />
        <Tab.Screen name="Enquiries" component={EnquiryListScreen} options={{ title: "Leads" }} />
        <Tab.Screen name="Analytics" component={EnrolmentAnalyticsScreen} options={{ title: "Reports" }} />
        <Tab.Screen name="More" component={MoreStackNavigator} options={{ title: "More" }} />
      </Tab.Navigator>
      <AiAssistChatModal visible={showAiAssist} onClose={() => setShowAiAssist(false)} />
    </TabBarScrollProvider>
  );
}
