import { Navigate, Route, Routes } from "react-router-dom";
import AboutPage from "./components/Pages/AboutPage";
import StoriesPage from "./components/Pages/StoriesPage";
import StartPage from "./components/Pages/StartPage";
import TodosPage from "./components/Pages/TodosPage";
import PdfRequestPage from "./components/Pages/PdfRequestPage";
import SideNavigation from "./components/Tools/SideNavigation";
import SnackBar from "./components/Tools/SnackBar";

export default function App() {
	return (
		<div className="app-shell">
			<SideNavigation />
			<main className="main-content">
				<Routes>
					<Route path="/" element={<StartPage />} />
					<Route path="/about" element={<AboutPage />} />
					<Route path="/todos" element={<TodosPage />} />
					<Route path="/stories" element={<StoriesPage />} />
					<Route path="/pdf-request" element={<PdfRequestPage />} />
					<Route path="*" element={<Navigate to="/" replace />} />
				</Routes>
			</main>
			<SnackBar />
		</div>
	);
}
